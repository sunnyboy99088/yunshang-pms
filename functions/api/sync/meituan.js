const ALLOWED_MT_ORIGINS = [
  "https://me.meituan.com",
  "https://eb.meituan.com"
];

function corsHeaders(request) {
  const origin = request.headers.get("Origin") || "";
  const allowOrigin = ALLOWED_MT_ORIGINS.includes(origin)
    ? origin
    : "https://me.meituan.com";
  return {
    "Access-Control-Allow-Origin": allowOrigin,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, X-Meituan-Sync-Key",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin"
  };
}

function respJson(request, data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      ...corsHeaders(request),
      "Content-Type": "application/json; charset=utf-8"
    }
  });
}

function formatDateMMDD(str, ts) {
  if (str && typeof str === "string") {
    const m = str.match(/(\d{4}-)?(\d{2}-\d{2})/);
    if (m) return m[2];
  }
  if (typeof ts === "number" && ts > 0) {
    const d = new Date(ts);
    const mm = String(d.getMonth() + 1).padStart(2, "0");
    const dd = String(d.getDate()).padStart(2, "0");
    return `${mm}-${dd}`;
  }
  return "";
}

function calcNights(o, dIn, dOut) {
  const totalRN = o?.partRefundInfo?.totalRoomNightCount;
  if (typeof totalRN === "number" && totalRN > 0) return totalRN;

  const models = Array.isArray(o?.checkInDateModels) ? o.checkInDateModels : [];
  let nightsCount = 0;
  for (const m of models) {
    if (Array.isArray(m?.roomNightsInfo) && m.roomNightsInfo.length > 0) {
      nightsCount += m.roomNightsInfo.length;
    }
  }
  if (nightsCount > 0) return nightsCount;

  if (dIn && dOut) {
    const t1 = new Date(`2026-${dIn}`).getTime();
    const t2 = new Date(`2026-${dOut}`).getTime();
    if (!Number.isNaN(t1) && !Number.isNaN(t2) && t2 > t1) {
      return Math.max(1, Math.round((t2 - t1) / 86400000));
    }
  }
  return 1;
}

function formatPriceYuanNum(fen) {
  if (typeof fen !== "number" || Number.isNaN(fen)) return 0;
  return Number((fen / 100).toFixed(2));
}

function mapMeituanOrder(o) {
  const orderNo = String(o?.orderId || "").trim();
  const roomName = String(o?.roomName || "").replace(/\s+/g, " ").trim();

  const dIn = formatDateMMDD(o?.checkInDateString, o?.checkInDate);
  const dOut = formatDateMMDD(o?.checkOutDateString, o?.checkOutDate);
  const days = calcNights(o, dIn, dOut);
  const stayRange = [dIn && dOut ? `${dIn} 至 ${dOut}` : (dIn || dOut), `${days}晚`]
    .filter(Boolean)
    .join(" ");

  const fenPrice =
    typeof o?.floorPrice === "number"
      ? o.floorPrice
      : (typeof o?.realFloorPrice === "number" ? o.realFloorPrice : o?.price);
  const bottomPrice = formatPriceYuanNum(fenPrice);

  const guestNames = [];
  if (Array.isArray(o?.guests)) {
    o.guests.forEach((g) => g?.name && guestNames.push(g.name));
  }
  if (guestNames.length === 0 && Array.isArray(o?.contacts)) {
    o.contacts.forEach((c) => c?.name && guestNames.push(c.name));
  }
  const guestName = guestNames.join("、") || "-";

  const statusText = String(o?.orderDisplayLabel || o?.status || "-").trim();
  const roomCnt = o?.roomCount ? `${o.roomCount}间` : "";
  const totalRN = o?.partRefundInfo?.totalRoomNightCount;
  const refundRN = o?.partRefundInfo?.totalRefundRoomRightCount;
  const nightParts = [];
  if (roomCnt) nightParts.push(roomCnt);
  if (typeof totalRN === "number") nightParts.push(`总间夜:${totalRN}`);
  if (typeof refundRN === "number") nightParts.push(`已退间夜:${refundRN}`);
  const nightDetail = nightParts.join(" / ") || "-";

  // room_type_hint 尽量保留房型、入住/离店、状态、间夜详情，方便前端直接展示
  const summaryParts = [];
  if (roomName) summaryParts.push(roomName);
  if (stayRange) summaryParts.push(stayRange);
  if (statusText && statusText !== "-") summaryParts.push(`[${statusText}]`);
  if (nightDetail && nightDetail !== "-") summaryParts.push(`(${nightDetail})`);
  const roomTypeHint = summaryParts.join(" ") || "美团房型";

  const isCanceled = /取消|CANCELED/i.test(`${statusText} ${o?.status || ""}`);

  return {
    orderNo,
    platform: "美团",
    guestName,
    roomTypeHint,
    days,
    bottomPrice,
    isCanceled
  };
}

export async function onRequestOptions(context) {
  return new Response(null, { status: 204, headers: corsHeaders(context.request) });
}

export async function onRequestPost(context) {
  const { request, env } = context;

  const expectedKey = env.MEITUAN_SYNC_KEY;
  const providedKey = request.headers.get("X-Meituan-Sync-Key") || "";
  if (!expectedKey || providedKey !== expectedKey) {
    return respJson(request, { ok: false, error: "同步密钥无效或未配置" }, 401);
  }

  const db = env.DB;
  if (!db) {
    return respJson(request, { ok: false, error: "未绑定 D1 数据库 DB" }, 500);
  }

  let body;
  try {
    body = await request.json();
  } catch (err) {
    return respJson(request, { ok: false, error: "请求体不是合法 JSON" }, 400);
  }

  const results = Array.isArray(body?.results)
    ? body.results
    : (Array.isArray(body?.data?.results) ? body.data.results : null);

  if (!results) {
    return respJson(request, { ok: false, error: "缺少 results 数组" }, 400);
  }

  try {
    const nowIso = new Date().toISOString();
    const newVersion = String(Date.now());
    const statements = [];
    let syncedCount = 0;

    for (const rawOrder of results) {
      const item = mapMeituanOrder(rawOrder);
      if (!item.orderNo) continue;

      const existing = await db
        .prepare("SELECT order_no, id_card, phone, used, used_room, created_at FROM online_orders WHERE order_no = ?1")
        .bind(item.orderNo)
        .first();

      if (existing) {
        const nextUsed = existing.used ? 1 : ((!existing.used_room && item.isCanceled) ? 1 : 0);
        statements.push(
          db.prepare(`
            UPDATE online_orders
            SET platform = ?1,
                guest_name = ?2,
                room_type_hint = ?3,
                days = ?4,
                bottom_price = ?5,
                used = ?6
            WHERE order_no = ?7
          `).bind(
            item.platform,
            item.guestName,
            item.roomTypeHint,
            item.days,
            item.bottomPrice,
            nextUsed,
            item.orderNo
          )
        );
      } else {
        statements.push(
          db.prepare(`
            INSERT INTO online_orders (
              order_no, platform, guest_name, id_card, phone, room_type_hint, days, bottom_price, used, used_room, created_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)
          `).bind(
            item.orderNo,
            item.platform,
            item.guestName,
            "",
            "",
            item.roomTypeHint,
            item.days,
            item.bottomPrice,
            item.isCanceled ? 1 : 0,
            "",
            nowIso
          )
        );
      }
      syncedCount += 1;
    }

    statements.push(
      db.prepare("INSERT OR REPLACE INTO system_config (cfg_key, cfg_value, updated_at) VALUES (?1, ?2, ?3)")
        .bind("syncVersion", JSON.stringify(newVersion), nowIso)
    );

    if (statements.length > 0) {
      await db.batch(statements);
    }

    return respJson(request, {
      ok: true,
      syncedCount,
      version: newVersion
    });
  } catch (err) {
    return respJson(request, { ok: false, error: err.message }, 500);
  }
}
