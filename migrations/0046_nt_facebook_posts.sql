-- Nguyet Thu: one automatic Facebook Page post per product. Additive only.
-- product_id is the primary key so the cron can never post the same product
-- twice, even if two ticks overlap: the INSERT is the claim.
CREATE TABLE IF NOT EXISTS nt_fb_posts (
 product_id TEXT PRIMARY KEY,
 item_id TEXT NOT NULL,
 draft_id INTEGER NOT NULL,
 page_id TEXT NOT NULL,
 state TEXT NOT NULL DEFAULT 'posting' CHECK(state IN ('posting','posted','failed')),
 fb_post_id TEXT,
 error_code TEXT,
 created_at TEXT NOT NULL DEFAULT (datetime('now')),
 updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS nt_fb_posts_state ON nt_fb_posts(state,updated_at);
