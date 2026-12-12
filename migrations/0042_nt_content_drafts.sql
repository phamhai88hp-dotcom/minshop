-- Nguyet Thu: AI content drafts and AI runtime state. Additive only.
-- A draft never changes the catalog by itself: an admin approves it, and only
-- then is products.description written (price, stock and orders are never touched).
CREATE TABLE IF NOT EXISTS nt_content_drafts (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 item_id TEXT NOT NULL,
 product_id TEXT NOT NULL,
 state TEXT NOT NULL DEFAULT 'queued' CHECK(state IN ('queued','ready','approved','rejected','failed')),
 facts_key TEXT,
 description TEXT,
 facebook TEXT,
 tiktok TEXT,
 zalo TEXT,
 extracted TEXT NOT NULL DEFAULT '{}',
 missing TEXT NOT NULL DEFAULT '[]',
 flags TEXT NOT NULL DEFAULT '[]',
 provider TEXT,
 attempts INTEGER NOT NULL DEFAULT 0,
 error_code TEXT,
 created_at TEXT NOT NULL DEFAULT (datetime('now')),
 updated_at TEXT NOT NULL DEFAULT (datetime('now')),
 approved_at TEXT
);
-- At most one open draft per SKU, so the cron and an admin click cannot queue twice.
CREATE UNIQUE INDEX IF NOT EXISTS nt_content_drafts_open ON nt_content_drafts(item_id) WHERE state IN ('queued','ready');
CREATE INDEX IF NOT EXISTS nt_content_drafts_state ON nt_content_drafts(state,id);
CREATE TABLE IF NOT EXISTS nt_ai_runtime (
 key TEXT PRIMARY KEY,
 value TEXT NOT NULL,
 updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
-- Owner's free-form notes per SKU (messy/incomplete is fine). Kept apart from
-- products.description so an approved rewrite never overwrites what was typed.
CREATE TABLE IF NOT EXISTS nt_sku_notes (
 item_id TEXT PRIMARY KEY,
 notes TEXT NOT NULL DEFAULT '',
 updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
