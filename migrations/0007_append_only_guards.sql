-- 财务流水与审计日志数据库级追加保护。
-- 允许管理员更新 ledger_records 的 audit_status / locked / shift_transfer，
-- 其余业务事实字段禁止更新；任何角色都不能删除既有流水。
CREATE TRIGGER IF NOT EXISTS trg_ledger_immutable_update
BEFORE UPDATE OF biz_date, biz_time, shift, room_id, guest_name, id_card,
  pay_mode, channel, biz_type, description, std_fee, fee, deposit, cashier
ON ledger_records
BEGIN
  SELECT RAISE(ABORT, 'ledger business facts are immutable');
END;

CREATE TRIGGER IF NOT EXISTS trg_ledger_no_delete
BEFORE DELETE ON ledger_records
BEGIN
  SELECT RAISE(ABORT, 'ledger records are append-only');
END;

CREATE TRIGGER IF NOT EXISTS trg_peripheral_logs_no_update
BEFORE UPDATE ON peripheral_logs
BEGIN
  SELECT RAISE(ABORT, 'peripheral logs are append-only');
END;

CREATE TRIGGER IF NOT EXISTS trg_peripheral_logs_no_delete
BEFORE DELETE ON peripheral_logs
BEGIN
  SELECT RAISE(ABORT, 'peripheral logs are append-only');
END;

CREATE TRIGGER IF NOT EXISTS trg_finance_events_no_update
BEFORE UPDATE ON finance_audit_events
BEGIN
  SELECT RAISE(ABORT, 'finance audit events are append-only');
END;

CREATE TRIGGER IF NOT EXISTS trg_finance_events_no_delete
BEFORE DELETE ON finance_audit_events
BEGIN
  SELECT RAISE(ABORT, 'finance audit events are append-only');
END;

CREATE TRIGGER IF NOT EXISTS trg_inventory_events_no_update
BEFORE UPDATE ON inventory_audit_events
BEGIN
  SELECT RAISE(ABORT, 'inventory audit events are append-only');
END;

CREATE TRIGGER IF NOT EXISTS trg_inventory_events_no_delete
BEFORE DELETE ON inventory_audit_events
BEGIN
  SELECT RAISE(ABORT, 'inventory audit events are append-only');
END;
