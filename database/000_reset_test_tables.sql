-- 仅删除 PMS 业务表和测试数据，不会删除 Cloudflare D1 数据库资源、Pages 项目或绑定。
-- 必须先确认当前源码已部署并准备立即执行 001_fresh_schema.sql。
PRAGMA foreign_keys = OFF;
DROP TABLE IF EXISTS handover_snapshots;
DROP TABLE IF EXISTS recovery_orders;
DROP TABLE IF EXISTS finance_business_operations;
DROP TABLE IF EXISTS finance_audit_events;
DROP TABLE IF EXISTS inventory_audit_events;
DROP TABLE IF EXISTS ledger_records;
DROP TABLE IF EXISTS pms_active_shift;
DROP TABLE IF EXISTS peripheral_logs;
DROP TABLE IF EXISTS peripheral_incidents;
DROP TABLE IF EXISTS cafe_rentals;
DROP TABLE IF EXISTS peripherals;
DROP TABLE IF EXISTS peripheral_categories;
DROP TABLE IF EXISTS online_orders;
DROP TABLE IF EXISTS police_web_registry;
DROP TABLE IF EXISTS rooms;
DROP TABLE IF EXISTS payment_channels;
DROP TABLE IF EXISTS permission_audit_logs;
DROP TABLE IF EXISTS role_permissions; -- 清理旧版本遗留表
DROP TABLE IF EXISTS sync_lock;
DROP TABLE IF EXISTS system_config;
DROP TABLE IF EXISTS login_attempts;
DROP TABLE IF EXISTS user_sessions;
DROP TABLE IF EXISTS users;
PRAGMA foreign_keys = ON;
