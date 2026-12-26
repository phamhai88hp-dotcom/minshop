-- 0055: product videos made by the video builder (scripts/video, GitHub Actions).
-- Admin → Video sản phẩm queues a job; the builder claims it, cuts/joins the
-- product's own approved photos and clips, adds the narration Hải approved, runs
-- the measurement gate, and leaves the file in the private FILES bucket for Hải
-- to approve. Nothing is posted anywhere. Additive.
CREATE TABLE IF NOT EXISTS nt_video_jobs (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  public_id    TEXT    NOT NULL UNIQUE,
  product_id   INTEGER NOT NULL REFERENCES products(id),
  -- queued → running → review | qc_failed | error ; review → approved | discarded
  state        TEXT    NOT NULL DEFAULT 'queued',
  script       TEXT    NOT NULL,
  voice        TEXT    NOT NULL DEFAULT 'vi-VN-HoaiMyNeural',
  captions     INTEGER NOT NULL DEFAULT 1,
  sources      TEXT    NOT NULL,          -- JSON [{kind:'image'|'clip', key, label}]
  voice_key    TEXT,                      -- FILES: Hải's own recording (optional)
  music_key    TEXT,                      -- FILES: background music (optional)
  video_key    TEXT,                      -- FILES: result
  poster_key   TEXT,
  bytes        INTEGER,
  duration_ms  INTEGER,
  qc           TEXT,                      -- JSON report of the gate
  message      TEXT,                      -- plain Vietnamese: what to do next
  attempts     INTEGER NOT NULL DEFAULT 0,
  created_by   TEXT,
  decided_by   TEXT,
  claimed_at   TEXT,
  finished_at  TEXT,
  decided_at   TEXT,
  created_at   TEXT    NOT NULL DEFAULT (datetime('now')),
  updated_at   TEXT    NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_nt_video_jobs_state ON nt_video_jobs(state, id);
CREATE INDEX IF NOT EXISTS idx_nt_video_jobs_product ON nt_video_jobs(product_id, id);
