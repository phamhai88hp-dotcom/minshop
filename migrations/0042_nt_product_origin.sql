-- Demo classification is explicit and never inferred at deletion time.
CREATE TABLE IF NOT EXISTS nt_product_origin (
 product_id TEXT PRIMARY KEY REFERENCES products(public_id),
 origin TEXT NOT NULL CHECK(origin IN ('demo','real','unclassified')),
 evidence TEXT NOT NULL,
 classified_at TEXT NOT NULL DEFAULT(datetime('now'))
);
INSERT OR IGNORE INTO nt_product_origin(product_id,origin,evidence)
 SELECT public_id,'unclassified','existing_catalog_requires_review' FROM products WHERE public_id IS NOT NULL;
CREATE TRIGGER IF NOT EXISTS nt_origin_new AFTER INSERT ON products WHEN NEW.public_id IS NOT NULL BEGIN
 INSERT OR IGNORE INTO nt_product_origin(product_id,origin,evidence) VALUES(NEW.public_id,'unclassified','new_catalog_entry');
END;
CREATE TRIGGER IF NOT EXISTS nt_origin_remove BEFORE DELETE ON products WHEN OLD.public_id IS NOT NULL BEGIN
 DELETE FROM nt_product_origin WHERE product_id=OLD.public_id;
END;
CREATE VIEW IF NOT EXISTS nt_demo_candidates AS
 SELECT p.public_id,p.slug,p.name,p.active,o.origin,
 CASE WHEN p.slug IN ('d01','d02','d03','h21','h18') AND p.image_key LIKE 'demo-nguyet-thu/%' THEN 'seed_slug_and_demo_image'
 WHEN p.slug IN ('vt01-demo','vt02-demo','kv01-demo','kv02-demo','m01-demo','dn04-demo') AND p.description LIKE '%Mẫu ý tưởng AI:%' THEN 'editorial_seed_marker'
 ELSE NULL END AS evidence
 FROM products p JOIN nt_product_origin o ON o.product_id=p.public_id
 WHERE o.origin='demo' OR (o.origin='unclassified' AND ((p.slug IN ('d01','d02','d03','h21','h18') AND p.image_key LIKE 'demo-nguyet-thu/%') OR (p.slug IN ('vt01-demo','vt02-demo','kv01-demo','kv02-demo','m01-demo','dn04-demo') AND p.description LIKE '%Mẫu ý tưởng AI:%')));
