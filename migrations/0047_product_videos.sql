-- 0047: short product clips (MP4, muted, ~10 s) cut by the cron from the
-- owner's original video in Google Drive (src/features/integrations/nt-video-clip.ts).
-- Shown on the product page like a moving photo. Additive.
CREATE TABLE IF NOT EXISTS product_videos (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id  INTEGER NOT NULL REFERENCES products(id),
  video_key   TEXT    NOT NULL UNIQUE,
  source_asset TEXT,
  bytes       INTEGER NOT NULL,
  created_at  TEXT    NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_product_videos_product ON product_videos(product_id, id);
