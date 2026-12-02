import { onRequestPost as loginPost } from "../functions/api/auth/login.js";
import { onRequestGet as meGet } from "../functions/api/auth/me.js";
import { onRequestPost as logoutPost } from "../functions/api/auth/logout.js";
import { onRequestGet as usersGet, onRequestPost as usersPost } from "../functions/api/users.js";
import { onRequestGet as bootstrapGet, onRequestPost as bootstrapPost } from "../functions/api/bootstrap.js";
import {
  onRequestOptions as meituanOptions,
  onRequestPost as meituanPost
} from "../functions/api/sync/meituan.js";
import {
  onRequestOptions as ctripOptions,
  onRequestPost as ctripPost
} from "../functions/api/sync/ctrip.js";
import { jsonResp, getAuthenticatedUser } from "../functions/api/_auth.js";

function jsonError(error, status = 500) {
  return new Response(JSON.stringify({ ok: false, error }), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8" }
  });
}

function methodNotAllowed() {
  return jsonError("不支持的请求方法", 405);
}

function normalizePathname(rawPathname) {
  if (!rawPathname || rawPathname === "/") return "/";
  return rawPathname.replace(/\/+$/, "") || "/";
}

async function handleOnlineOrderCheckin(context) {
  const user = await getAuthenticatedUser(context);
  if (!user) {
    return jsonResp({ ok: false, error: "未登录或登录已过期" }, 401);
  }

  const db = context.env.DB;
  if (!db) {
    return jsonResp({ ok: false, error: "D1 数据库未绑定" }, 500);
  }

  try {
    const body = await context.request.json();
    const orderNo = String(body.orderNo || body.order_no || "").trim();
    const roomId = String(body.roomId || body.room_id || "").trim();
    const guestName = String(body.guestName || body.guest_name || "").trim();
    const idCard = String(body.idCard || body.id_card || "").trim();
    const phone = String(body.phone || "").trim();
    const deposit = Number(body.deposit ?? 0);
    const nowStr = new Date().toISOString().replace("T", " ").slice(0, 19);
    const checkinTime = String(body.checkinTime || body.checkin_time || nowStr);
    const checkoutTime = String(body.checkoutTime || body.checkout_time || "");
    const operatorName = String(
      body.operatorName || body.operator_name || user.display_name || user.username || "收银员"
    );

    if (!orderNo || !roomId) {
      return jsonResp({ ok: false, error: "缺少订单号或房号" }, 400);
    }

    const order = await db
      .prepare("SELECT * FROM online_orders WHERE order_no = ?1")
      .bind(orderNo)
      .first();

    if (!order) {
      return jsonResp({ ok: false, error: "未找到对应的线上订单" }, 404);
    }
    if (Number(order.status) === 1) {
      return jsonResp({ ok: false, error: "该订单已取消，无法办理入住" }, 400);
    }

    const bookedRooms = Math.max(1, Number(order.booked_rooms ?? 1));
    const currentBooked2 = Math.max(0, Number(order.booked_rooms_2 ?? 0));
    if (currentBooked2 >= bookedRooms || Number(order.used) === 1) {
      return jsonResp({ ok: false, error: "该订单所有预订房间均已办理入住" }, 400);
    }

    const room = await db.prepare("SELECT * FROM rooms WHERE id = ?1").bind(roomId).first();
    if (!room) {
      return jsonResp({ ok: false, error: `房间 ${roomId} 不存在` }, 404);
    }

    const nextBooked2 = currentBooked2 + 1;
    const isAllUsed = nextBooked2 >= bookedRooms ? 1 : 0;
    const existingRooms = (order.used_room || "")
      .split("/")
      .map((s) => s.trim())
      .filter(Boolean);
    if (!existingRooms.includes(roomId)) existingRooms.push(roomId);
    const nextUsedRoom = existingRooms.join("/");

    const finalGuestName = guestName || order.guest_name || "";
    const finalIdCard = idCard || order.id_card || "";
    const finalPhone = phone || order.phone || "";
    const perRoomFee = Number((Number(order.bottom_price || 0) / bookedRooms).toFixed(2));
    const days = Math.max(1, Number(order.days || 1));
    const bizDate = checkinTime.slice(0, 10) || nowStr.slice(0, 10);
    const bizTime = checkinTime.slice(11, 19) || nowStr.slice(11, 19);
    const ledgerId = `LED_${Date.now()}_${roomId}`;

    const stayPayload = {
      guestName: finalGuestName,
      idCard: finalIdCard,
      phone: finalPhone,
      payMode: "online",
      channel: order.platform,
      orderNo,
      bookedRooms,
      bookedRooms2: nextBooked2,
      stayType: "day",
      days,
      hours: 0,
      fee: perRoomFee,
      deposit,
      checkinTime,
      checkoutTime,
      peripherals: []
    };

    const stmts = [
      db
        .prepare(
          `UPDATE online_orders
           SET booked_rooms_2 = ?1,
               used = ?2,
               used_room = ?3,
               guest_name = ?4,
               id_card = ?5,
               phone = ?6,
               updated_at = ?7
           WHERE order_no = ?8`
        )
        .bind(
          nextBooked2,
          isAllUsed,
          nextUsedRoom,
          finalGuestName,
          finalIdCard,
          finalPhone,
          nowStr,
          orderNo
        ),
      db
        .prepare(
          `INSERT INTO online_order_checkins (
            order_no, platform, room_id, guest_name, id_card, phone,
            booked_rooms, booked_rooms_2, checkin_time, checkout_time, operator_name, created_at
          ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)`
        )
        .bind(
          orderNo,
          order.platform,
          roomId,
          finalGuestName,
          finalIdCard,
          finalPhone,
          bookedRooms,
          nextBooked2,
          checkinTime,
          checkoutTime,
          operatorName,
          nowStr
        ),
      db
        .prepare(
          `UPDATE rooms
           SET status = 'occupied',
               stay_json = ?1,
               updated_at = ?2
           WHERE id = ?3`
        )
        .bind(JSON.stringify(stayPayload), nowStr, roomId),
      db
        .prepare(
          `INSERT INTO room_stays (
            room_id, guest_name, id_card, phone, booked_rooms, booked_rooms_2,
            pay_mode, channel, order_no, stay_type, days, hours, fee, deposit,
            checkin_time, checkout_time, peripherals_json, updated_at
          ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'online', ?7, ?8, 'day', ?9, 0, ?10, ?11, ?12, ?13, '[]', ?14)
          ON CONFLICT(room_id) DO UPDATE SET
            guest_name = excluded.guest_name,
            id_card = excluded.id_card,
            phone = excluded.phone,
            booked_rooms = excluded.booked_rooms,
            booked_rooms_2 = excluded.booked_rooms_2,
            pay_mode = excluded.pay_mode,
            channel = excluded.channel,
            order_no = excluded.order_no,
            stay_type = excluded.stay_type,
            days = excluded.days,
            hours = excluded.hours,
            fee = excluded.fee,
            deposit = excluded.deposit,
            checkin_time = excluded.checkin_time,
            checkout_time = excluded.checkout_time,
            peripherals_json = excluded.peripherals_json,
            updated_at = excluded.updated_at`
        )
        .bind(
          roomId,
          finalGuestName,
          finalIdCard,
          finalPhone,
          bookedRooms,
          nextBooked2,
          order.platform,
          orderNo,
          days,
          perRoomFee,
          deposit,
          checkinTime,
          checkoutTime,
          nowStr
        ),
      db
        .prepare(
          `INSERT INTO ledger_records (
            id, biz_date, biz_time, shift, room_id, guest_name, id_card,
            pay_mode, channel, biz_type, description, std_fee, fee, deposit,
            cashier, audit_status, locked, shift_transfer
          ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'online', ?8, 'checkin', ?9, ?10, ?11, ?12, ?13, 'auto_exempt', 0, '')`
        )
        .bind(
          ledgerId,
          bizDate,
          bizTime,
          body.shift || "早班",
          roomId,
          finalGuestName,
          finalIdCard,
          order.platform,
          `线上订单(${orderNo})第${nextBooked2}/${bookedRooms}间入住`,
          Number(room.default_day_price ?? perRoomFee),
          perRoomFee,
          deposit,
          operatorName
        ),
      db
        .prepare(
          `INSERT INTO ledger_entries (
            id, biz_date, biz_time, shift_name, room_id, guest_name, id_card, phone,
            booked_rooms, booked_rooms_2, pay_mode, channel, biz_type, description,
            checkout_time, std_fee, fee, deposit, cashier, audit_status, locked, created_at
          ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, 'online', ?11, 'checkin', ?12, ?13, ?14, ?15, ?16, ?17, 'auto_exempt', 0, ?18)`
        )
        .bind(
          ledgerId,
          bizDate,
          bizTime,
          body.shift || "早班",
          roomId,
          finalGuestName,
          finalIdCard,
          finalPhone,
          bookedRooms,
          nextBooked2,
          order.platform,
          `线上订单(${orderNo})第${nextBooked2}/${bookedRooms}间入住`,
          checkoutTime,
          Number(room.default_day_price ?? perRoomFee),
          perRoomFee,
          deposit,
          operatorName,
          nowStr
        )
    ];

    await db.batch(stmts);

    return jsonResp({
      ok: true,
      orderNo,
      roomId,
      bookedRooms,
      bookedRooms2: nextBooked2,
      used: isAllUsed,
      usedRoom: nextUsedRoom,
      ledgerId
    });
  } catch (err) {
    return jsonResp({ ok: false, error: err.message || String(err) }, 500);
  }
}

async function dispatchApi(pathname, context) {
  const method = context.request.method.toUpperCase();

  if (pathname === "/api/auth/login") {
    if (method === "POST") return await loginPost(context);
    return methodNotAllowed();
  }

  if (pathname === "/api/auth/me") {
    if (method === "GET") return await meGet(context);
    return methodNotAllowed();
  }

  if (pathname === "/api/auth/logout") {
    if (method === "POST") return await logoutPost(context);
    return methodNotAllowed();
  }

  if (pathname === "/api/users") {
    if (method === "GET") return await usersGet(context);
    if (method === "POST") return await usersPost(context);
    return methodNotAllowed();
  }

  if (pathname === "/api/bootstrap") {
    if (method === "GET") return await bootstrapGet(context);
    if (method === "POST") return await bootstrapPost(context);
    return methodNotAllowed();
  }

  if (pathname === "/api/online-orders/checkin") {
    if (method === "POST") return await handleOnlineOrderCheckin(context);
    return methodNotAllowed();
  }

  if (pathname === "/api/sync/meituan") {
    if (method === "OPTIONS") return await meituanOptions(context);
    if (method === "POST") return await meituanPost(context);
    return methodNotAllowed();
  }

  if (pathname === "/api/sync/ctrip") {
    if (method === "OPTIONS") return await ctripOptions(context);
    if (method === "POST") return await ctripPost(context);
    return methodNotAllowed();
  }

  return jsonError("接口不存在", 404);
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const pathname = normalizePathname(url.pathname);
    const context = { request, env, ctx };

    if (pathname.startsWith("/api/")) {
      try {
        return await dispatchApi(pathname, context);
      } catch (err) {
        console.error("API 路由执行异常:", err);
        return jsonError(err?.message || "服务器内部错误", 500);
      }
    }

    if (env.ASSETS && typeof env.ASSETS.fetch === "function") {
      return await env.ASSETS.fetch(request);
    }

    return new Response("未配置静态资源绑定 ASSETS", { status: 500 });
  }
};
