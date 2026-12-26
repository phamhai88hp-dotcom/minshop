-- Independent physical count snapshots; do not infer opening totals.
CREATE TABLE IF NOT EXISTS nt_physical_counts (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 command_id TEXT NOT NULL UNIQUE,
 item_id TEXT NOT NULL,
 total_qty INTEGER NOT NULL CHECK(typeof(total_qty)='integer' AND total_qty BETWEEN 0 AND 1000000),
 sale_qty INTEGER NOT NULL CHECK(typeof(sale_qty)='integer' AND sale_qty BETWEEN 0 AND total_qty),
 event_id INTEGER NOT NULL,
 note TEXT NOT NULL CHECK(length(trim(note)) BETWEEN 1 AND 300),
 created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS nt_physical_counts_item ON nt_physical_counts(item_id,id DESC);
CREATE TRIGGER IF NOT EXISTS nt_physical_count_guard BEFORE INSERT ON nt_physical_counts BEGIN
 SELECT RAISE(ABORT,'stock_changed') WHERE NOT EXISTS(SELECT 1 FROM nt_stock_units WHERE item_id=NEW.item_id AND available=NEW.sale_qty);
 SELECT RAISE(ABORT,'count_command_missing') WHERE NOT EXISTS(SELECT 1 FROM nt_stock_commands WHERE command_id=NEW.command_id AND item_id=NEW.item_id AND operation='count' AND after_qty=NEW.sale_qty);
 SELECT RAISE(ABORT,'event_changed') WHERE NEW.event_id<>COALESCE((SELECT MAX(id) FROM nt_stock_events WHERE item_id=NEW.item_id),0);
END;
