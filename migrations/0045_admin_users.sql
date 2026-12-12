-- Staff accounts for the Admin. The store owner is NOT a row here: the owner keeps
-- the setup-wizard password (settings.admin_password_hash) and always has every
-- permission. Each staff row carries its own PBKDF2 hash and a comma-separated
-- permission list (see src/features/auth/permissions.ts).
CREATE TABLE IF NOT EXISTS admin_users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  display_name TEXT NOT NULL DEFAULT '',
  password_hash TEXT NOT NULL,
  permissions TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Who changed what in the Admin. One row per mutating Admin request. actor_id 0 =
-- store owner. `changes` is JSON {field: [before, after]} when the target row could
-- be snapshotted, otherwise the submitted (non-secret) fields as {field: [null, value]}.
CREATE TABLE IF NOT EXISTS admin_audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  actor_id INTEGER NOT NULL,
  actor_name TEXT NOT NULL,
  method TEXT NOT NULL,
  path TEXT NOT NULL,
  action TEXT NOT NULL,
  target TEXT NOT NULL DEFAULT '',
  status INTEGER NOT NULL,
  changes TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS admin_audit_actor ON admin_audit_log(actor_id, id DESC);
CREATE INDEX IF NOT EXISTS admin_audit_time ON admin_audit_log(id DESC);
