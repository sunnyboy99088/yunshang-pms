-- 财务及外设事件审计日志：追加写入，不由 bootstrap 全量同步删除。
CREATE TABLE IF NOT EXISTS finance_audit_events (
  event_id TEXT PRIMARY KEY,
  ledger_id TEXT NOT NULL,
  event_kind TEXT NOT NULL,
  amount REAL NOT NULL DEFAULT 0,
  deposit REAL NOT NULL DEFAULT 0,
  biz_date TEXT NOT NULL DEFAULT '',
  shift_name TEXT NOT NULL DEFAULT '',
  operator_id TEXT NOT NULL DEFAULT '',
  operator_name TEXT NOT NULL DEFAULT '',
  operator_role TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  payload_json TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS idx_finance_audit_events_date_shift ON finance_audit_events(biz_date, shift_name);
CREATE INDEX IF NOT EXISTS idx_finance_audit_events_ledger ON finance_audit_events(ledger_id);

CREATE TABLE IF NOT EXISTS inventory_audit_events (
  event_id TEXT PRIMARY KEY,
  event_kind TEXT NOT NULL,
  peripheral_name TEXT NOT NULL DEFAULT '',
  quantity INTEGER NOT NULL DEFAULT 0,
  amount REAL NOT NULL DEFAULT 0,
  operator_id TEXT NOT NULL DEFAULT '',
  operator_name TEXT NOT NULL DEFAULT '',
  operator_role TEXT NOT NULL DEFAULT '',
  event_time TEXT NOT NULL,
  business_date TEXT NOT NULL DEFAULT '',
  shift_name TEXT NOT NULL DEFAULT '',
  payload_json TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS idx_inventory_audit_events_date_shift ON inventory_audit_events(business_date, shift_name);
