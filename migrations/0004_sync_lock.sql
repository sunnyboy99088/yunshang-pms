-- D1 全量状态同步写入锁，使用带过期时间的原子租约避免并发覆盖。
CREATE TABLE IF NOT EXISTS sync_lock (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  lock_token TEXT NOT NULL DEFAULT '',
  expires_at INTEGER NOT NULL DEFAULT 0
);
INSERT OR IGNORE INTO sync_lock (id, lock_token, expires_at) VALUES (1, '', 0);
