-- PMS 员工角色扩展：Cashier / director / admin
-- 保留现有账号与密码哈希，仅调整 role CHECK 约束。
CREATE TABLE users_new (
  id TEXT PRIMARY KEY,
  username TEXT UNIQUE NOT NULL,
  display_name TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('admin', 'director', 'cashier')),
  password_salt TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);
INSERT INTO users_new (id, username, display_name, role, password_salt, password_hash, enabled, created_at)
SELECT id, username, display_name,
       CASE WHEN role = 'admin' THEN 'admin' WHEN role = 'director' THEN 'director' ELSE 'cashier' END,
       password_salt, password_hash, enabled, created_at
FROM users;
DROP TABLE users;
ALTER TABLE users_new RENAME TO users;
