-- Orders closed outside the website (Facebook, Zalo, TikTok, at the shop...)
-- entered in Admin → Đơn hàng → Nhập đơn ngoài. The order itself lives in the
-- normal orders/order_items tables (so reports and the monthly sheet see it);
-- this table keeps where it came from and the original evidence.
CREATE TABLE IF NOT EXISTS nt_external_orders (
  order_id INTEGER PRIMARY KEY REFERENCES orders(id),
  channel TEXT NOT NULL CHECK(channel IN ('facebook','zalo','tiktok','shopee','offline','other')),
  source_kind TEXT NOT NULL CHECK(source_kind IN ('text','image','sheet','manual')),
  batch_id TEXT NOT NULL,
  evidence_key TEXT,
  evidence_name TEXT,
  evidence_mime TEXT,
  drive_file_id TEXT,
  drive_attempts INTEGER NOT NULL DEFAULT 0,
  ai_provider TEXT,
  note TEXT NOT NULL DEFAULT '',
  created_by TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS nt_external_orders_drive ON nt_external_orders(drive_file_id, drive_attempts) WHERE evidence_key IS NOT NULL;
