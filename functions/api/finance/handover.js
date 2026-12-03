import { jsonResp, getAuthenticatedUser } from "../../_auth.js";

function hotelNow() {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).formatToParts(new Date());
  const v = Object.fromEntries(parts.map(p => [p.type, p.value]));
  return { date: `${v.year}-${v.month}-${v.day}`, time: `${v.hour}:${v.minute}:${v.second}` };
}
const money = n => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const fail = (error, status = 400) => jsonResp({ ok: false, error }, status);

export async function onRequestPost(context) {
  const user = await getAuthenticatedUser(context);
  if (!user) return fail("未登录或登录已过期", 401);
  let body;
  try { body = await context.request.json(); } catch { return fail("请求格式错误"); }
  const db = context.env.DB;
  const action = String(body?.action || "submit");

  if (action === "approve" || action === "reject") {
    if (user.role !== "admin") return fail("只有超级管理员可以审核或驳回交接班", 403);
    const snapshotId = String(body?.snapshotId || "").trim();
    const note = String(body?.note || "").trim().slice(0, 500);
    if (!snapshotId || (action === "reject" && !note)) return fail("交接班编号或驳回原因无效");
    const snap = await db.prepare("SELECT * FROM handover_snapshots WHERE id=?1").bind(snapshotId).first();
    if (!snap) return fail("交接班记录不存在", 404);
    if (snap.audit_status !== "pending") return fail("该交接班已处理，请刷新后重试", 409);
    const activeBeforeAudit = await db.prepare("SELECT shift_name,business_date,status FROM pms_active_shift WHERE id=1").first();
    if (!activeBeforeAudit || activeBeforeAudit.status !== "pending" || activeBeforeAudit.shift_name !== snap.shift || activeBeforeAudit.business_date !== snap.biz_date) {
      return fail("当前营业班次与待审核交班记录不一致，请刷新页面并联系管理员核对", 409);
    }
    const now = hotelNow(), at = `${now.date} ${now.time}`;
    const nextStatus = action === "approve" ? "approved" : "rejected";
    const nextShift = snap.shift === "白班" ? "夜班" : "白班";
    let nextCashier = snap.cashier || "";
    if (nextCashier === "张悦") nextCashier = "林娜";
    else if (nextCashier === "林娜") nextCashier = "张悦";
    const syncVersion = String(Date.now());
    const statements = [
      db.prepare("UPDATE handover_snapshots SET audit_status=?1,auditor=?2,audit_time=?3,audit_note=?4 WHERE id=?5 AND audit_status='pending'")
        .bind(nextStatus, user.displayName, at, action === "reject" ? note : "", snapshotId)
    ];
    if (action === "reject") {
      statements.push(db.prepare(`UPDATE ledger_records SET locked=0 WHERE id IN (SELECT value FROM json_each(?1))
        AND EXISTS(SELECT 1 FROM handover_snapshots WHERE id=?2 AND audit_status='rejected')`)
        .bind(snap.locked_ledger_ids || "[]", snapshotId));
      statements.push(db.prepare(`UPDATE pms_active_shift SET status='open', opened_by=?1, opened_by_name=?2, opened_at=?3
        WHERE id=1 AND shift_name=?4 AND business_date=?5 AND status='pending'
        AND EXISTS(SELECT 1 FROM handover_snapshots WHERE id=?6 AND audit_status='rejected')`)
        .bind(user.id, snap.cashier, at, snap.shift, snap.biz_date, snapshotId));
      statements.push(db.prepare("INSERT OR REPLACE INTO system_config(cfg_key,cfg_value,updated_at) SELECT 'currentShiftName',?1,?2 WHERE EXISTS(SELECT 1 FROM pms_active_shift WHERE id=1 AND shift_name=?3 AND status='open')")
        .bind(JSON.stringify(snap.shift), at, snap.shift));
      statements.push(db.prepare("INSERT OR REPLACE INTO system_config(cfg_key,cfg_value,updated_at) SELECT 'currentCashier',?1,?2 WHERE EXISTS(SELECT 1 FROM pms_active_shift WHERE id=1 AND shift_name=?3 AND status='open')")
        .bind(JSON.stringify(String(snap.cashier || "")), at, snap.shift));
    } else {
      statements.push(db.prepare(`UPDATE pms_active_shift SET shift_name=?1,business_date=?2,opened_by=?3,opened_by_name=?4,opened_at=?5,status='open'
        WHERE id=1 AND shift_name=?6 AND business_date=?7 AND status='pending'
        AND EXISTS(SELECT 1 FROM handover_snapshots WHERE id=?8 AND audit_status='approved')`)
        .bind(nextShift, now.date, user.id, nextCashier, at, snap.shift, snap.biz_date, snapshotId));
      statements.push(db.prepare("INSERT OR REPLACE INTO system_config(cfg_key,cfg_value,updated_at) SELECT 'currentShiftName',?1,?2 WHERE EXISTS(SELECT 1 FROM pms_active_shift WHERE id=1 AND shift_name=?3 AND status='open')")
        .bind(JSON.stringify(nextShift), at, nextShift));
      statements.push(db.prepare("INSERT OR REPLACE INTO system_config(cfg_key,cfg_value,updated_at) SELECT 'currentCashier',?1,?2 WHERE EXISTS(SELECT 1 FROM pms_active_shift WHERE id=1 AND shift_name=?3 AND status='open')")
        .bind(JSON.stringify(nextCashier), at, nextShift));
    }
    statements.push(db.prepare(`INSERT INTO finance_audit_events(event_id,ledger_id,event_kind,amount,deposit,biz_date,shift_name,operator_id,operator_name,operator_role,created_at,payload_json)
      SELECT ?1,?2,?3,0,0,?4,?5,?6,?7,?8,?9,?10 WHERE EXISTS(SELECT 1 FROM handover_snapshots WHERE id=?11 AND audit_status=?12)`)
      .bind(`handover:${snapshotId}:${action}`, `HANDOVER-${snapshotId}`, action === "approve" ? "handover_approved" : "handover_rejected", snap.biz_date, snap.shift, user.id, user.displayName, user.role, at, JSON.stringify({ snapshotId, note }), snapshotId, nextStatus));
    statements.push(db.prepare("UPDATE system_config SET cfg_value=?1,updated_at=?2 WHERE cfg_key='syncVersion' AND EXISTS(SELECT 1 FROM handover_snapshots WHERE id=?3 AND audit_status=?4)")
      .bind(JSON.stringify(syncVersion), at, snapshotId, nextStatus));
    await db.batch(statements);
    const updated = await db.prepare("SELECT * FROM handover_snapshots WHERE id=?1").bind(snapshotId).first();
    if (!updated || updated.audit_status !== nextStatus) return fail("交接班审核状态未成功更新，请刷新后核对", 409);
    let lockedLedgerIds = [];
    try { lockedLedgerIds = JSON.parse(updated.locked_ledger_ids || "[]"); } catch {}
    const activeAfter = await db.prepare("SELECT shift_name,business_date,status FROM pms_active_shift WHERE id=1").first();
    const activeShiftReverted = action === "reject" && activeAfter?.status === "open" && activeAfter?.shift_name === snap.shift;
    return jsonResp({ ok: true, snapshot: {
      id: updated.id, pushTime: updated.push_time, date: updated.biz_date, shift: updated.shift, cashier: updated.cashier,
      offlineNet: updated.offline_net, onlineTotal: updated.online_total, depositNet: updated.deposit_net,
      roomCount: updated.room_count, lockedLedgerIds, auditStatus: updated.audit_status,
      auditor: updated.auditor, auditTime: updated.audit_time, auditNote: updated.audit_note
    }, unlockedLedgerIds: action === "reject" ? lockedLedgerIds : [], activeShiftReverted,
    activeShift: activeAfter ? { ...activeAfter, cashier: action === "reject" ? snap.cashier : nextCashier } : null, version: syncVersion });
  }

  if (action !== "submit") return fail("不支持的交接班操作");
  const key = String(body?.idempotencyKey || "").trim();
  if (!/^[A-Za-z0-9_-]{12,100}$/.test(key)) return fail("交接班幂等请求编号无效");
  const prior = await db.prepare("SELECT result_json FROM finance_business_operations WHERE idempotency_key=?1").bind(key).first();
  if (prior) { let x = {}; try { x = JSON.parse(prior.result_json || "{}"); } catch {} return jsonResp({ ok: true, replay: true, ...x }); }

  const shift = await db.prepare("SELECT shift_name,business_date,status FROM pms_active_shift WHERE id=1").first();
  if (!shift) return fail("营业班次尚未初始化，请刷新页面后重试", 409);
  if (shift.status === "pending") return fail("当前交班正在等待超级管理员审核，请勿重复提交", 409);
  if (shift.status !== "open") return fail("当前营业班次不可交班", 409);
  const pending = await db.prepare("SELECT id FROM handover_snapshots WHERE audit_status='pending' LIMIT 1").first();
  if (pending) return fail("已有交班记录等待审核，请先完成审核", 409);
  const rows = await db.prepare("SELECT id,pay_mode,fee,deposit FROM ledger_records WHERE biz_date=?1 AND shift=?2 AND locked=0 ORDER BY biz_time,id")
    .bind(shift.business_date, shift.shift_name).all();
  const ledgers = rows.results || [];
  const ids = ledgers.map(x => String(x.id));
  const idsJson = JSON.stringify(ids);
  const offlineNet = money(ledgers.filter(x => x.pay_mode === "offline").reduce((s, x) => s + Number(x.fee || 0), 0));
  const onlineTotal = money(ledgers.filter(x => x.pay_mode === "online").reduce((s, x) => s + Number(x.fee || 0), 0));
  const depositNet = money(ledgers.reduce((s, x) => s + Number(x.deposit || 0), 0));
  const cashier = user.displayName;
  const nextShift = shift.shift_name === "白班" ? "夜班" : "白班";
  let nextCashier = cashier;
  if (cashier === "张悦") nextCashier = "林娜";
  else if (cashier === "林娜") nextCashier = "张悦";
  const now = hotelNow(), at = `${now.date} ${now.time}`;
  const syncVersion = String(Date.now());
  const snapshotId = `HO-${shift.business_date.replace(/-/g, "")}-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
  const operationId = `OP${crypto.randomUUID().replace(/-/g, "")}`;
  const snapshot = {
    id: snapshotId, pushTime: at, date: shift.business_date, shift: shift.shift_name, cashier,
    offlineNet, onlineTotal, depositNet, roomCount: ids.length, lockedLedgerIds: ids,
    auditStatus: "pending", auditor: "", auditTime: "", auditNote: ""
  };
  const result = { snapshot, nextShiftName: nextShift, nextCashier, version: syncVersion };
  const statements = [
    db.prepare(`UPDATE ledger_records SET locked=1
      WHERE biz_date=?1 AND shift=?2 AND locked=0
      AND id IN (SELECT value FROM json_each(?3))
      AND (SELECT COUNT(*) FROM ledger_records WHERE id IN (SELECT value FROM json_each(?3)) AND locked=0)=?4`)
      .bind(shift.business_date, shift.shift_name, idsJson, ids.length),
    db.prepare(`INSERT INTO handover_snapshots(id,push_time,biz_date,shift,cashier,offline_net,online_total,deposit_net,room_count,locked_ledger_ids,audit_status,auditor,audit_time,audit_note)
      SELECT ?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,'pending','','',''
      WHERE EXISTS(SELECT 1 FROM pms_active_shift WHERE id=1 AND shift_name=?4 AND business_date=?3 AND status='open')
      AND (SELECT COUNT(*) FROM ledger_records WHERE id IN (SELECT value FROM json_each(?10)) AND locked=1)=?9`)
      .bind(snapshotId, at, shift.business_date, shift.shift_name, cashier, offlineNet, onlineTotal, depositNet, ids.length, idsJson),
    db.prepare(`INSERT INTO finance_business_operations(operation_id,idempotency_key,operation_type,ledger_id,room_id,operator_id,operator_name,operator_role,created_at,result_json)
      SELECT ?1,?2,'handover',?3,'',?4,?5,?6,?7,?8 WHERE EXISTS(SELECT 1 FROM handover_snapshots WHERE id=?9)`)
      .bind(operationId, key, `HANDOVER-${snapshotId}`, user.id, user.displayName, user.role, at, JSON.stringify(result), snapshotId),
    db.prepare(`UPDATE pms_active_shift SET status='pending'
      WHERE id=1 AND shift_name=?1 AND business_date=?2 AND status='open'
      AND EXISTS(SELECT 1 FROM handover_snapshots WHERE id=?3)`)
      .bind(shift.shift_name, shift.business_date, snapshotId),
    db.prepare("INSERT OR REPLACE INTO system_config(cfg_key,cfg_value,updated_at) SELECT 'syncVersion',?1,?2 WHERE EXISTS(SELECT 1 FROM finance_business_operations WHERE idempotency_key=?3)")
      .bind(JSON.stringify(syncVersion), at, key)
  ];
  try {
    await db.batch(statements);
    const committed = await db.prepare("SELECT result_json FROM finance_business_operations WHERE idempotency_key=?1").bind(key).first();
    if (!committed) return fail("交接班数据发生并发变化，未完成交班，请刷新后重试", 409);
    let saved = {}; try { saved = JSON.parse(committed.result_json || "{}"); } catch {}
    return jsonResp({ ok: true, ...saved });
  } catch (err) {
    console.error("服务端交接班失败", err);
    return fail("交接班未完成，请刷新后核对", 409);
  }
}
