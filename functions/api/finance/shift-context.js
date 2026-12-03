import { jsonResp, getAuthenticatedUser } from "../../_auth.js";

function hotelNow() {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23"
  }).formatToParts(new Date());
  const v = Object.fromEntries(parts.map(p => [p.type, p.value]));
  return { date: `${v.year}-${v.month}-${v.day}`, time: `${v.hour}:${v.minute}:${v.second}` };
}

export async function onRequestGet(context) {
  const user = await getAuthenticatedUser(context);
  if (!user) return jsonResp({ ok: false, error: "未登录或登录已过期" }, 401);
  const db = context.env.DB;
  let row = await db.prepare("SELECT shift_name, business_date, opened_by_name, opened_at, status FROM pms_active_shift WHERE id=1").first();
  if (!row) {
    const now = hotelNow();
    const at = `${now.date} ${now.time}`;
    await db.prepare(`INSERT OR IGNORE INTO pms_active_shift
      (id, shift_name, business_date, opened_by, opened_by_name, opened_at, status)
      VALUES (1, '白班', ?1, ?2, ?3, ?4, 'open')`)
      .bind(now.date, user.id, user.displayName, at).run();
    row = await db.prepare("SELECT shift_name, business_date, opened_by_name, opened_at, status FROM pms_active_shift WHERE id=1").first();
  }
  return jsonResp({ ok: true, activeShift: row || null });
}

export async function onRequestPost(context) {
  const user = await getAuthenticatedUser(context);
  if (!user) return jsonResp({ ok: false, error: "未登录或登录已过期" }, 401);
  return jsonResp({ ok: false, error: "手动开启或切换班次已取消，请通过交接班流程自动切换白班/夜班" }, 410);
}
