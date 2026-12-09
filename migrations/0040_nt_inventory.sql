-- Additive: the existing Minshop stock columns remain authoritative available stock.
CREATE TABLE IF NOT EXISTS nt_skus (
  item_id TEXT PRIMARY KEY, sku TEXT NOT NULL UNIQUE COLLATE NOCASE,
  product_id TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('product','variant')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
INSERT OR IGNORE INTO nt_skus(item_id,sku,product_id,kind)
 SELECT public_id,CASE WHEN slug IN ('d01','d02','d03','h21','h18') THEN upper(slug)
 WHEN slug IN ('vt01-demo','vt02-demo','kv01-demo','kv02-demo','m01-demo','dn04-demo') THEN upper(replace(slug,'-demo',''))
 ELSE 'NT-'||upper(public_id) END,public_id,'product' FROM products WHERE public_id IS NOT NULL;
INSERT OR IGNORE INTO nt_skus(item_id,sku,product_id,kind)
 SELECT v.public_id,'NT-'||upper(v.public_id),p.public_id,'variant' FROM product_variants v JOIN products p ON p.id=v.product_id WHERE v.public_id IS NOT NULL;
CREATE TABLE IF NOT EXISTS nt_profiles (
 product_id TEXT PRIMARY KEY, technique TEXT NOT NULL DEFAULT 'unknown' CHECK(technique IN ('unknown','relief','wheel-painted','mold-painted','rustic')),
 height_mm INTEGER CHECK(height_mm>0), mouth_mm INTEGER CHECK(mouth_mm>0), body_mm INTEGER CHECK(body_mm>0),
 glaze TEXT NOT NULL DEFAULT '', supplier TEXT NOT NULL DEFAULT '', cost_vnd INTEGER CHECK(cost_vnd>=0),
 verified INTEGER NOT NULL DEFAULT 0 CHECK(verified IN (0,1)), notes TEXT NOT NULL DEFAULT '',
 updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS nt_stock_events (
 id INTEGER PRIMARY KEY AUTOINCREMENT, item_id TEXT NOT NULL, before_qty INTEGER NOT NULL, after_qty INTEGER NOT NULL,
 source TEXT NOT NULL, command_id TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS nt_stock_events_item ON nt_stock_events(item_id,id DESC);
INSERT INTO nt_stock_events(item_id,before_qty,after_qty,source)
 SELECT public_id,0,stock,'opening' FROM products WHERE public_id IS NOT NULL;
INSERT INTO nt_stock_events(item_id,before_qty,after_qty,source)
 SELECT public_id,0,stock,'opening' FROM product_variants WHERE public_id IS NOT NULL;
CREATE TRIGGER IF NOT EXISTS nt_product_insert AFTER INSERT ON products WHEN NEW.public_id IS NOT NULL BEGIN
 INSERT INTO nt_skus(item_id,sku,product_id,kind) VALUES(NEW.public_id,'NT-'||upper(NEW.public_id),NEW.public_id,'product');
 INSERT INTO nt_stock_events(item_id,before_qty,after_qty,source) VALUES(NEW.public_id,0,NEW.stock,'opening');
END;
CREATE TRIGGER IF NOT EXISTS nt_variant_insert AFTER INSERT ON product_variants WHEN NEW.public_id IS NOT NULL BEGIN
 INSERT INTO nt_skus(item_id,sku,product_id,kind) SELECT NEW.public_id,'NT-'||upper(NEW.public_id),public_id,'variant' FROM products WHERE id=NEW.product_id;
 INSERT INTO nt_stock_events(item_id,before_qty,after_qty,source) VALUES(NEW.public_id,0,NEW.stock,'opening');
END;
CREATE TRIGGER IF NOT EXISTS nt_product_stock AFTER UPDATE OF stock ON products WHEN OLD.stock<>NEW.stock AND NEW.public_id IS NOT NULL BEGIN
 INSERT INTO nt_stock_events(item_id,before_qty,after_qty,source) VALUES(NEW.public_id,OLD.stock,NEW.stock,'system');
END;
CREATE TRIGGER IF NOT EXISTS nt_variant_stock AFTER UPDATE OF stock ON product_variants WHEN OLD.stock<>NEW.stock AND NEW.public_id IS NOT NULL BEGIN
 INSERT INTO nt_stock_events(item_id,before_qty,after_qty,source) VALUES(NEW.public_id,OLD.stock,NEW.stock,'system');
END;
CREATE TRIGGER IF NOT EXISTS nt_product_delete AFTER DELETE ON products WHEN OLD.public_id IS NOT NULL BEGIN
 INSERT INTO nt_stock_events(item_id,before_qty,after_qty,source) VALUES(OLD.public_id,OLD.stock,0,'deleted');
END;
CREATE TRIGGER IF NOT EXISTS nt_variant_delete AFTER DELETE ON product_variants WHEN OLD.public_id IS NOT NULL BEGIN
 INSERT INTO nt_stock_events(item_id,before_qty,after_qty,source) VALUES(OLD.public_id,OLD.stock,0,'deleted');
END;
CREATE VIEW IF NOT EXISTS nt_stock_units AS
 SELECT s.item_id,s.sku,s.product_id,p.name AS name,p.stock AS available,p.active AS active
 FROM nt_skus s JOIN products p ON p.public_id=s.item_id WHERE s.kind='product'
 AND NOT EXISTS(SELECT 1 FROM product_variants v WHERE v.product_id=p.id AND v.active=1)
 UNION ALL
 SELECT s.item_id,s.sku,s.product_id,p.name||' / '||v.label,v.stock,p.active*v.active
 FROM nt_skus s JOIN product_variants v ON v.public_id=s.item_id JOIN products p ON p.id=v.product_id
 WHERE s.kind='variant' AND v.active=1;
CREATE TABLE IF NOT EXISTS nt_stock_commands (
 command_id TEXT PRIMARY KEY, item_id TEXT NOT NULL,
 operation TEXT NOT NULL CHECK(operation IN ('receive','issue','damage','return','count','external','cancel')),
 qty INTEGER NOT NULL CHECK(typeof(qty)='integer' AND qty BETWEEN 0 AND 1000000),
 channel TEXT NOT NULL DEFAULT '' CHECK(channel IN ('','facebook','zalo','tiktok','shopee','offline','other')),
 reference TEXT NOT NULL DEFAULT '', note TEXT NOT NULL,
 price_vnd INTEGER CHECK(price_vnd>=0),
 before_qty INTEGER NOT NULL, after_qty INTEGER NOT NULL,
 created_at TEXT NOT NULL DEFAULT (datetime('now')),
 CHECK(qty>0 OR operation='count'),
 CHECK(operation NOT IN ('external','cancel') OR (channel<>'' AND length(reference)>0)),
 CHECK(after_qty>=0)
);
CREATE UNIQUE INDEX IF NOT EXISTS nt_external_unique ON nt_stock_commands(channel,reference,operation) WHERE operation IN ('external','cancel');
CREATE TRIGGER IF NOT EXISTS nt_command_guard BEFORE INSERT ON nt_stock_commands BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM nt_stock_units WHERE item_id=NEW.item_id AND available=NEW.before_qty) THEN RAISE(ABORT,'stock_changed') END;
 SELECT CASE WHEN NEW.operation='external' AND NOT EXISTS(SELECT 1 FROM nt_stock_units WHERE item_id=NEW.item_id AND active=1) THEN RAISE(ABORT,'inactive_item') END;
 SELECT CASE WHEN NEW.operation='cancel' AND NOT EXISTS(SELECT 1 FROM nt_stock_commands WHERE operation='external' AND channel=NEW.channel AND reference=NEW.reference AND item_id=NEW.item_id AND qty=NEW.qty) THEN RAISE(ABORT,'missing_external') END;
 SELECT CASE WHEN NEW.after_qty<>CASE NEW.operation WHEN 'count' THEN NEW.qty WHEN 'receive' THEN NEW.before_qty+NEW.qty WHEN 'return' THEN NEW.before_qty+NEW.qty WHEN 'cancel' THEN NEW.before_qty+NEW.qty ELSE NEW.before_qty-NEW.qty END THEN RAISE(ABORT,'invalid_delta') END;
END;
CREATE TRIGGER IF NOT EXISTS nt_command_apply AFTER INSERT ON nt_stock_commands BEGIN
 UPDATE products SET stock=NEW.after_qty WHERE public_id=NEW.item_id;
 UPDATE product_variants SET stock=NEW.after_qty WHERE public_id=NEW.item_id;
 UPDATE nt_stock_events SET command_id=NEW.command_id,source=NEW.operation
 WHERE id=(SELECT MAX(id) FROM nt_stock_events WHERE item_id=NEW.item_id) AND NEW.before_qty<>NEW.after_qty;
END;
-- SKU remains immutable, even if the product is renamed or deactivated.
