-- Phase 4: server-side business posting foundation. Additive only; preserves all existing records.
CREATE TABLE IF NOT EXISTS pms_active_shift (
  id INTEGER PRIMARY KEY CHECK(id = 1),
  shift_name TEXT NOT NULL CHECK(shift_name IN ('白班','夜班')),
  business_date TEXT NOT NULL,
  opened_by TEXT NOT NULL,
  opened_by_name TEXT NOT NULL,
  opened_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','pending','closed'))
);

CREATE TABLE IF NOT EXISTS finance_business_operations (
  operation_id TEXT PRIMARY KEY,
  idempotency_key TEXT NOT NULL UNIQUE,
  operation_type TEXT NOT NULL,
  ledger_id TEXT NOT NULL,
  room_id TEXT NOT NULL DEFAULT '',
  operator_id TEXT NOT NULL,
  operator_name TEXT NOT NULL,
  operator_role TEXT NOT NULL,
  created_at TEXT NOT NULL,
  result_json TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS idx_finance_operations_created ON finance_business_operations(created_at);
