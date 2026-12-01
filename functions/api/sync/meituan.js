/**
 * /functions/api/sync/meituan.js
 * 1. 保留 MeituanModule 订单标准化与办理入住逻辑
 * 2. 导出 Cloudflare Pages Functions 的 onRequestOptions / onRequestPost，接收美团订单并写入 D1 的 online_orders
 */
(function (global) {
  const DEFAULT_BOOKED_ROOMS = 1;
  const DEFAULT_BOOKED_ROOMS_2 = 0;

  const ORDER_STATUS_LABELS = {
    0: "已入住/已过离店",
    1: "订单取消",
  };

  const ALLOWED_ORIGINS = new Set([
    "https://me.meituan.com",
    "https://eb.meituan.com",
    "https://yunshang-pms.pages.dev",
  ]);

  function getCorsHeaders(request) {
    const origin = request.headers.get("Origin") || "";
    const allowOrigin = ALLOWED_ORIGINS.has(origin) ? origin : "https://me.meituan.com";
    return {
      "Access-Control-Allow-Origin": allowOrigin,
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, X-Meituan-Sync-Key",
      "Access-Control-Max-Age": "86400",
      "Vary": "Origin",
    };
  }

  function jsonResponse(data, status = 200, corsHeaders = {}) {
    return new Response(JSON.stringify(data), {
      status,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        ...corsHeaders,
      },
    });
  }

  function formatBeijingTime(date = new Date()) {
    const parts = new Intl.DateTimeFormat("zh-CN", {
      timeZone: "Asia/Shanghai",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    }).formatToParts(date);
    const map = {};
    for (const p of parts) {
      if (p.type !== "literal") map[p.type] = p.value;
    }
    return `${map.year}-${map.month}-${map.day} ${map.hour}:${map.minute}:${map.second}`;
  }

  function extractDateStr(rawDate, timestampMs) {
    if (typeof rawDate === "string" && rawDate.trim()) {
      const m = rawDate.trim().match(/\d{4}-\d{2}-\d{2}/);
      if (m) return m[0];
    }
    if (Number.isFinite(Number(timestampMs)) && Number(timestampMs) > 0) {
      const parts = new Intl.DateTimeFormat("zh-CN", {
        timeZone: "Asia/Shanghai",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).formatToParts(new Date(Number(timestampMs)));
      const map = {};
      for (const p of parts) {
        if (p.type !== "literal") map[p.type] = p.value;
      }
      return `${map.year}-${map.month}-${map.day}`;
    }
    return "";
  }

  function calcDays(raw, checkInDate, checkOutDate) {
    const totalRN = Number(raw?.partRefundInfo?.totalRoomNightCount);
    if (Number.isFinite(totalRN) && totalRN > 0) return totalRN;
    if (checkInDate && checkOutDate) {
      const t1 = Date.parse(`${checkInDate}T00:00:00+08:00`);
      const t2 = Date.parse(`${checkOutDate}T00:00:00+08:00`);
      if (Number.isFinite(t1) && Number.isFinite(t2) && t2 > t1) {
        return Math.max(1, Math.round((t2 - t1) / 86400000));
      }
    }
    return Math.max(1, parseInt(raw?.days ?? raw?.nights ?? 1, 10) || 1);
  }

  function normalizeText(val) {
    return val === undefined || val === null ? "" : String(val).trim();
  }

  function normalizeIdCard(val) {
    return normalizeText(val).toUpperCase();
  }

  function normalizePositiveInt(val, fallback) {
    const num = parseInt(val, 10);
    return Number.isFinite(num) && num >= 0 ? num : fallback;
  }

  function mapRawStatusToCode(rawStatus, rawLabel) {
    if (typeof rawStatus === "number" || /^\d+$/.test(normalizeText(rawStatus))) {
      return Number(rawStatus);
    }
    const s = normalizeText(rawStatus).toUpperCase();
    const label = normalizeText(rawLabel);
    if (s === "CANCELED" || s === "CANCELLED" || s === "REFUNDED" || label.includes("取消")) {
      return 1;
    }
    return 0;
  }

  function extractGuestName(raw) {
    if (Array.isArray(raw.guests) && raw.guests.length > 0) {
      const names = raw.guests.map((g) => normalizeText(g?.name)).filter(Boolean);
      if (names.length > 0) return names.join("、");
    }
    if (Array.isArray(raw.contacts) && raw.contacts.length > 0) {
      const names = raw.contacts.map((c) => normalizeText(c?.name)).filter(Boolean);
      if (names.length > 0) return names.join("、");
    }
    return normalizeText(raw.guest_name ?? raw.guestName ?? raw.bookerName ?? raw.contactName ?? "");
  }

  function parseOrderStatus(rawStatus) {
    const code = Number(rawStatus);
    if (Number.isInteger(code) && Object.prototype.hasOwnProperty.call(ORDER_STATUS_LABELS, code)) {
      return { code, label: ORDER_STATUS_LABELS[code], isUnknown: false };
    }
    return {
      code: Number.isNaN(code) ? rawStatus : code,
      label: `未知状态(${rawStatus ?? "空"})`,
      isUnknown: true,
    };
  }

  function parseUsedRooms(usedRoomStr) {
    if (!usedRoomStr) return { rooms: [], checkedInCount: 0 };
    const cleaned = String(usedRoomStr)
      .replace(/\([^)]*\)/g, "")
      .replace(/（[^）]*）/g, "")
      .trim();
    if (!cleaned) return { rooms: [], checkedInCount: 0 };
    const rooms = [...new Set(cleaned.split("/").map((s) => s.trim()).filter(Boolean))];
    return { rooms, checkedInCount: rooms.length };
  }

  function normalizeMeituanOrder(raw = {}) {
    const orderNo = normalizeText(raw.order_no ?? raw.orderNo ?? raw.orderId ?? "");
    const guestName = extractGuestName(raw);
    const idCard = normalizeIdCard(
      raw.id_card ?? raw.idCard ?? raw.certNo ?? raw.identityCard ?? raw.guests?.[0]?.identity ?? ""
    );
    const phone = normalizeText(
      raw.phone ?? raw.guest_phone ?? raw.guestPhone ?? raw.mobile ?? raw.guests?.[0]?.phone ?? ""
    );

    const bookedRooms = Math.max(
      1,
      normalizePositiveInt(raw.booked_rooms ?? raw.bookedRooms ?? raw.roomCount ?? raw.rooms, DEFAULT_BOOKED_ROOMS)
    );
    const bookedRooms2 = normalizePositiveInt(raw.booked_rooms_2 ?? raw.bookedRooms2, DEFAULT_BOOKED_ROOMS_2);

    const checkInDate = extractDateStr(raw.checkInDateString, raw.checkInDate);
    const checkOutDate = extractDateStr(raw.checkOutDateString, raw.checkOutDate);
    const platformStayRange =
      normalizeText(raw.platform_stay_range) ||
      (checkInDate && checkOutDate ? `${checkInDate}~${checkOutDate}` : checkInDate || checkOutDate || "");

    const days = calcDays(raw, checkInDate, checkOutDate);

    // 美团接口金额多为“分”，若传入 bottom_price/bottomPrice 已是元则直接取；否则取 realFloorPrice ?? floorPrice ?? price 除以 100
    let bottomPrice = 0;
    if (raw.bottom_price !== undefined || raw.bottomPrice !== undefined) {
      bottomPrice = Number(raw.bottom_price ?? raw.bottomPrice) || 0;
    } else {
      const fen = Number(raw.realFloorPrice ?? raw.floorPrice ?? raw.price ?? raw.settleAmount ?? raw.amount ?? 0) || 0;
      bottomPrice = Math.round(fen) / 100;
    }

    const statusCode =
      raw.status !== undefined && raw.status !== null && raw.status !== ""
        ? mapRawStatusToCode(raw.status, raw.orderDisplayLabel)
        : 0;

    const usedRoom = normalizeText(raw.used_room ?? raw.usedRoom ?? raw.roomNo ?? "");

    return {
      orderNo,
      order_no: orderNo,
      platform: "美团",
      status: statusCode,
      statusLabel: parseOrderStatus(statusCode).label,
      guestName,
      guest_name: guestName,
      idCard,
      id_card: idCard,
      phone,
      guest_phone: phone,
      bookedRooms,
      booked_rooms: bookedRooms,
      bookedRooms2,
      booked_rooms_2: bookedRooms2,
      days,
      bottomPrice,
      bottom_price: bottomPrice,
      roomTypeHint: normalizeText(raw.roomTypeHint ?? raw.room_type ?? raw.roomName ?? ""),
      platformStayRange,
      platform_stay_range: platformStayRange,
      usedRoom,
      used_room: usedRoom,
      used: bookedRooms2 >= bookedRooms || Boolean(raw.used),
      createdAt: normalizeText(raw.created_at ?? raw.bookingTimeString ?? raw.aptCreatTimeString ?? ""),
    };
  }

  async function fetchMeituanOrders(fetcher) {
    if (typeof fetcher !== "function") return [];
    const list = await fetcher();
    return Array.isArray(list) ? list.map(normalizeMeituanOrder) : [];
  }

  async function checkInMeituanOrder(params = {}, apiPost = null) {
    const orderNo = normalizeText(params.order_no ?? params.orderNo);
    const roomId = normalizeText(params.room_id ?? params.roomId);
    const guestName = normalizeText(params.guest_name ?? params.guestName);
    const idCard = normalizeIdCard(params.id_card ?? params.idCard);
    const phone = normalizeText(params.phone ?? params.guest_phone ?? params.guestPhone);

    if (!orderNo) {
      throw new Error("美团订单办理入住失败：order_no 不能为空");
    }

    const bookedRooms = Math.max(
      1,
      normalizePositiveInt(params.booked_rooms ?? params.bookedRooms, DEFAULT_BOOKED_ROOMS)
    );
    const prevBookedRooms2 = normalizePositiveInt(
      params.booked_rooms_2 ?? params.bookedRooms2,
      DEFAULT_BOOKED_ROOMS_2
    );
    const prevUsedRoom = normalizeText(params.used_room ?? params.usedRoom ?? "");
    const { rooms: usedRoomList, checkedInCount } = parseUsedRooms(prevUsedRoom);

    if (!guestName || !idCard || !phone) {
      throw new Error("美团订单办理入住失败：guest_name、id_card、phone 必须完整");
    }

    if (prevBookedRooms2 >= bookedRooms || checkedInCount >= bookedRooms) {
      throw new Error(`美团订单 ${orderNo} 已达到最大预订间数（${bookedRooms} 间），禁止重复办理入住`);
    }

    const nextBookedRooms2 = prevBookedRooms2 + 1;
    if (roomId && !usedRoomList.includes(roomId)) {
      usedRoomList.push(roomId);
    }
    const nextUsedRoom = usedRoomList.join("/");
    const isAllCompleted = nextBookedRooms2 >= bookedRooms;

    const payload = {
      order_no: orderNo,
      platform: "美团",
      room_id: roomId,
      guest_name: guestName,
      id_card: idCard,
      phone: phone,
      booked_rooms: bookedRooms,
      booked_rooms_2: nextBookedRooms2,
      used_room: nextUsedRoom,
      used: isAllCompleted ? 1 : 0,
      checkin_time: params.checkin_time || formatBeijingTime(new Date()),
      checkout_time: params.checkout_time || "",
    };

    if (typeof apiPost === "function") {
      await apiPost("/api/online-orders/checkin", payload);
    }

    return payload;
  }

  const MeituanModule = {
    DEFAULT_BOOKED_ROOMS,
    DEFAULT_BOOKED_ROOMS_2,
    ORDER_STATUS_LABELS,
    parseOrderStatus,
    parseUsedRooms,
    normalizeMeituanOrder,
    fetchMeituanOrders,
    checkInMeituanOrder,
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = MeituanModule;
  }
  global.MeituanModule = MeituanModule;

  // Cloudflare Pages Functions 入口：处理 CORS 预检
  global.onRequestOptions = async function onRequestOptions({ request }) {
    return new Response(null, {
      status: 204,
      headers: getCorsHeaders(request),
    });
  };

  // Cloudflare Pages Functions 入口：接收美团订单并写入 D1
  global.onRequestPost = async function onRequestPost({ request, env }) {
    const corsHeaders = getCorsHeaders(request);

    if (!env || !env.DB) {
      return jsonResponse({ ok: false, error: "D1 binding 'DB' is missing" }, 500, corsHeaders);
    }

    let body;
    try {
      body = await request.json();
    } catch {
      return jsonResponse({ ok: false, error: "Invalid JSON body" }, 400, corsHeaders);
    }

    const key = request.headers.get("X-Meituan-Sync-Key") || body?.syncKey || "";
    const expected = env.MEITUAN_SYNC_KEY || env.SYNC_KEY || "";
    if (!expected || key !== expected) {
      return jsonResponse({ ok: false, error: "Unauthorized" }, 401, corsHeaders);
    }

    const rawList = Array.isArray(body?.results)
      ? body.results
      : Array.isArray(body?.orders)
      ? body.orders
      : [];

    const nowStr = formatBeijingTime(new Date());
    const rows = rawList
      .map((item) => normalizeMeituanOrder(item))
      .filter((item) => item && item.order_no);

    if (rows.length === 0) {
      return jsonResponse({ ok: true, syncedCount: 0, message: "No valid orders" }, 200, corsHeaders);
    }

    const sql = `
      INSERT INTO online_orders (
        order_no, platform, status, guest_name, id_card, phone,
        room_type_hint, days, bottom_price, used, used_room, reserved_room,
        booked_rooms, booked_rooms_2, platform_stay_range, actual_stay_range,
        created_at, updated_at
      ) VALUES (
        ?1, ?2, ?3, ?4, ?5, ?6,
        ?7, ?8, ?9, ?10, ?11, ?12,
        ?13, ?14, ?15, ?16,
        ?17, ?18
      )
      ON CONFLICT(order_no) DO UPDATE SET
        status = CASE
          WHEN excluded.status = 1 THEN 1
          ELSE online_orders.status
        END,
        guest_name = CASE
          WHEN excluded.guest_name != '' THEN excluded.guest_name
          ELSE online_orders.guest_name
        END,
        id_card = CASE
          WHEN excluded.id_card != '' THEN excluded.id_card
          ELSE online_orders.id_card
        END,
        phone = CASE
          WHEN excluded.phone != '' THEN excluded.phone
          ELSE online_orders.phone
        END,
        room_type_hint = CASE
          WHEN excluded.room_type_hint != '' THEN excluded.room_type_hint
          ELSE online_orders.room_type_hint
        END,
        days = excluded.days,
        bottom_price = CASE
          WHEN excluded.bottom_price > 0 THEN excluded.bottom_price
          ELSE online_orders.bottom_price
        END,
        booked_rooms = excluded.booked_rooms,
        platform_stay_range = CASE
          WHEN excluded.platform_stay_range != '' THEN excluded.platform_stay_range
          ELSE online_orders.platform_stay_range
        END,
        updated_at = excluded.updated_at
    `;

    const statements = rows.map((r) =>
      env.DB.prepare(sql).bind(
        r.order_no,
        r.platform,
        r.status,
        r.guest_name,
        r.id_card,
        r.phone,
        r.room_type_hint,
        r.days,
        r.bottom_price,
        r.used ? 1 : 0,
        r.used_room,
        "",
        r.booked_rooms,
        r.booked_rooms_2,
        r.platform_stay_range,
        "",
        r.createdAt || nowStr,
        nowStr
      )
    );

    await env.DB.batch(statements);

    return jsonResponse(
      {
        ok: true,
        syncedCount: rows.length,
        orderNos: rows.map((r) => r.order_no),
      },
      200,
      corsHeaders
    );
  };
})(typeof window !== "undefined" ? window : globalThis);

export async function onRequestOptions(context) {
  return globalThis.onRequestOptions(context);
}

export async function onRequestPost(context) {
  return globalThis.onRequestPost(context);
}
