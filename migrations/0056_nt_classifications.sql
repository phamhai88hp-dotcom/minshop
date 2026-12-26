-- Phân loại gốm theo Bộ quy tắc v1.0 (Hải 2026-12-25). Additive only.
-- One append-only history per product: AI runs (kind 'ai', the rule book's
-- JSON from mục 11) and the owner's reviews (kind 'review'). Nothing here
-- changes products or categories: the review records the business decision
-- with who, when and why (mục 9), and a later AI run that disagrees with an
-- approved code is stored as REOPENED.
CREATE TABLE IF NOT EXISTS nt_classifications (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id    TEXT    NOT NULL,                -- products.public_id
  rule_version  TEXT    NOT NULL,
  kind          TEXT    NOT NULL CHECK (kind IN ('ai', 'review')),
  code          TEXT    NOT NULL CHECK (code IN ('VDN', 'VVT', 'KDN', 'BM', 'UNK', 'OTH')),
  review_status TEXT    NOT NULL CHECK (review_status IN ('PENDING', 'AUTO_VERIFIED', 'HUMAN_APPROVED', 'REJECTED', 'REOPENED')),
  result_json   TEXT,                            -- AI rows: the full JSON
  ai_run_id     INTEGER,                         -- review rows: the AI run that was judged
  reviewed_by   TEXT,
  reviewed_at   TEXT,
  reason        TEXT,
  created_at    TEXT    NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS nt_classifications_product ON nt_classifications (product_id, id DESC);
