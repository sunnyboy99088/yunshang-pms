const ALLOWED_CTRIP_ORIGINS = [
  "https://ebooking.ctrip.com"
];

function corsHeaders(request) {
  const origin = request.headers.get("Origin") || "";
  const allowOrigin = ALLOWED_CTRIP_ORIGINS.includes(origin)
    ? origin
    : "https://ebooking.ctrip.com";
  return {
    "Access-Control-Allow-Origin": allowOrigin,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, X-Ctrip-Sync-Key",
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

function formatDateMMDD(str) {
  if (!str || typeof str !== "string") return "";
  const m = str.match(/(\d{4}-)?(\d{2}-\d{2})/);
  return m ? m[2] : "";
}

function calcCtripNights(o, dIn, dOut) {
  const liveDaysNum = Number(o?.liveDays);
  const qtyNum = Math.max(1, Number(o?.quantity) || 1);
  if (Number.isFinite(liveDaysNum) && liveDaysNum > 0) {
    return Math.round(liveDaysNum * qtyNum);
  }

  if (dIn && dOut) {
    const t1 = new Date(`2026-${dIn}`).getTime();
    const t2 = new Date(`2026-${dOut}`).getTime();
    if (!Number.isNaN(t1) && !Number.isNaN(t2) && t2 > t1) {
      return Math.max(1, Math.round((t2 - t1) / 86400000) * qtyNum);
    }
  }
  return qtyNum;
}

function parseCtripPriceYuan(o) {
  const raw =
    o?.amount !== undefined && o?.amount !== null && o?.amount !== ""
      ? Number(o.amount)
      : (typeof o?.totalCostPrice === "number" ? o.totalCostPrice : Number(o?.totalSalePrice));
  if (!Number.isFinite(raw)) return 0;
  return Number(raw.toFixed(2));
}

function mapCtripOrder(o) {
  const orderNo = String(o?.orderId || "").trim();
  const roomName = String(o?.roomName || "").replace(/\s+/g, " ").trim();

  const dIn = formatDateMMDD(o?.arrival);
  const dOut = formatDateMMDD(o?.departure);
  const days = calcCtripNights(o, dIn, dOut);
  const stayRange = [dIn && dOut ? `${dIn} 至 ${dOut}` : (dIn || dOut), `${days}晚`]
    .filter(Boolean)
    .join(" ");

  const bottomPrice = parseCtripPriceYuan(o);
  const guestName = String(o?.clientName || "").trim() || "-";

  const statusText = String(o?.orderStatusDesc || o?.orderStatusType || o?.orderTypeDesc || "-").trim();
  const qtyText = o?.quantity ? `${o.quantity}间` : "";
  const liveText = o?.liveDays ? `${o.liveDays}晚/间` : "";
  const remarkHint = String(o?.remarks || "").trim();

  const summaryParts = [];
  if (roomName) summaryParts.push(roomName);
  if (stayRange) summaryParts.push(stayRange);
  if (statusText && statusText !== "-") summaryParts.push(`[${statusText}]`);
  const detailParts = [qtyText, liveText].filter(Boolean);
  if (detailParts.length > 0) summaryParts.push(`(${detailParts.join(" / ")})`);
  if (remarkHint) summaryParts.push(`备注:${remarkHint}`);

  const roomTypeHint = summaryParts.join(" ") || "携程房型";
  const isCanceled = /取消|CANCELED/i.test(
    `${statusText} ${o?.orderStatusType || ""} ${o?.orderStatusTypeStr || ""} ${o?.orderTypeDesc || ""}`
  );

  return {
    orderNo,
    platform: "携程",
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

  const expectedKey = env.CTRIIP_SYNC_KEY;
  const providedKey = request.headers.get("X-Ctrip-Sync-Key") || "";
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

  const orderList = Array.isArray(body?.orderList)
    ? body.orderList
    : (Array.isArray(body?.data?.orderList) ? body.data.orderList : null);

  if (!orderList) {
    return respJson(request, { ok: false, error: "缺少 orderList 数组" }, 400);
  }

  try {
    const nowIso = new Date().toISOString();
    const newVersion = String(Date.now());
    const statements = [];
    let syncedCount = 0;

    for (const rawOrder of orderList) {
      const item = mapCtripOrder(rawOrder);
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