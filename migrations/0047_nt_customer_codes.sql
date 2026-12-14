-- Customer codes (KH-0001…) for "Phân tích khách hàng". The AI only ever sees
-- the code; this table, which maps it back to a customer, stays in D1.
-- key = 'p:<last 9 phone digits>' | 'e:<email>' | 'n:<name without tone marks>'.
CREATE TABLE IF NOT EXISTS nt_customer_codes (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  key TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
