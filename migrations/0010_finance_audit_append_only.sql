-- Phase 4G: protect immutable finance operations, recovery orders and handover facts.
-- Audit status fields on handover_snapshots remain mutable through the admin-only API.

CREATE TRIGGER IF NOT EXISTS trg_recovery_orders_no_update
BEFORE UPDATE ON recovery_orders
BEGIN
  SELECT RAISE(ABORT, 'recovery orders are append-only');
END;

CREATE TRIGGER IF NOT EXISTS trg_recovery_orders_no_delete
BEFORE DELETE ON recovery_orders
BEGIN
  SELECT RAISE(ABORT, 'recovery orders are append-only');
END;

CREATE TRIGGER IF NOT EXISTS trg_finance_operations_no_update
BEFORE UPDATE ON finance_business_operations
BEGIN
  SELECT RAISE(ABORT, 'finance business operations are append-only');
END;

CREATE TRIGGER IF NOT EXISTS trg_finance_operations_no_delete
BEFORE DELETE ON finance_business_operations
BEGIN
  SELECT RAISE(ABORT, 'finance business operations are append-only');
END;

CREATE TRIGGER IF NOT EXISTS trg_handover_facts_no_update
BEFORE UPDATE OF id, push_time, biz_date, shift, cashier, offline_net, online_total,
  deposit_net, room_count, locked_ledger_ids
ON handover_snapshots
BEGIN
  SELECT RAISE(ABORT, 'handover business facts are immutable');
END;

CREATE TRIGGER IF NOT EXISTS trg_handover_no_delete
BEFORE DELETE ON handover_snapshots
BEGIN
  SELECT RAISE(ABORT, 'handover snapshots are append-only');
END;
