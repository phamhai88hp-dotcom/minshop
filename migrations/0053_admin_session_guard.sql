-- Security review 2026-12-15 (additive only).
-- 1. Sessions ended with "Đăng xuất": a copied cookie must stop working too.
--    sig = the session token's signature; exp = its own expiry (rows past it are
--    useless and are deleted on the next logout).
CREATE TABLE IF NOT EXISTS admin_revoked_sessions (
  sig TEXT PRIMARY KEY,
  exp INTEGER NOT NULL
);
-- 2. Per-account wrong-password counter, so guessing from many IPs (which the
--    per-IP edge limiter can't see) still stops: 10 wrong in 15 min → that
--    username is locked for 15 min. Counted for any typed username, existing or
--    not, so the lock does not reveal which accounts exist.
CREATE TABLE IF NOT EXISTS admin_login_guard (
  username TEXT PRIMARY KEY,
  fails INTEGER NOT NULL DEFAULT 0,
  window_start INTEGER NOT NULL,
  locked_until INTEGER NOT NULL DEFAULT 0
);
