// Run: node --experimental-strip-types scripts/check-ceramics-demo.mjs
// Local SQLite only, with representative schema for the catalog seed. Does not
// claim to replace the full Wrangler/D1 integration and browser test suite.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { currencyDecimals, toMinorUnits, toMajorUnits, formatMoney } from '../src/money.ts';
import { mediaUrl } from '../src/features/media/url.ts';

const db = new DatabaseSync(':memory:');
db.exec(`
  PRAGMA foreign_keys=ON;
  CREATE TABLE products(id INTEGER PRIMARY KEY, name TEXT NOT NULL, slug TEXT UNIQUE, description TEXT,
    price_cents INTEGER NOT NULL, currency TEXT NOT NULL, image_key TEXT, stock INTEGER NOT NULL,
    weight_grams INTEGER, requires_shipping INTEGER NOT NULL, public_id TEXT UNIQUE);
  CREATE TABLE categories(id INTEGER PRIMARY KEY, name TEXT NOT NULL, slug TEXT UNIQUE, public_id TEXT UNIQUE);
  CREATE TABLE product_categories(product_id INTEGER REFERENCES products(id),
    category_id INTEGER REFERENCES categories(id), PRIMARY KEY(product_id,category_id));
  CREATE TABLE product_images(id INTEGER PRIMARY KEY, product_id INTEGER REFERENCES products(id),
    image_key TEXT NOT NULL, position INTEGER NOT NULL, alt TEXT, public_id TEXT UNIQUE);
`);
const statements = readFileSync(new URL('../seed-demo.sql', import.meta.url), 'utf8')
  .split('\n').filter(line => !line.trim().startsWith('--')).join('\n')
  .split(';').map(s => s.trim()).filter(Boolean);
assert.equal(statements.length, 21);
for (let run = 1; run <= 3; run++) {
  db.exec('BEGIN');
  for (const s of statements) db.prepare(s).run();
  db.exec('COMMIT');
  for (const [table, count] of Object.entries({ products: 6, categories: 3, product_categories: 6, product_images: 6 })) {
    assert.equal(db.prepare('SELECT count(*) AS n FROM ' + table).get().n, count);
  }
  console.log('Seed run', run, 'PASS');
}
const rows = db.prepare('SELECT * FROM products').all();
for (const row of rows) {
  assert.equal(row.currency, 'vnd');
  assert.ok(row.stock > 0 && row.weight_grams > 0);
  for (const label of ['Thông số mẫu:', 'Ứng dụng:', 'Bảo quản:', 'Lưu ý:', 'Nguồn ảnh CC0']) {
    assert.ok(row.description.includes(label));
  }
  const url = new URL(mediaUrl(row.image_key));
  assert.equal(url.protocol, 'https:');
  assert.equal(url.hostname, 'commons.wikimedia.org');
  assert.equal(url.searchParams.get('width'), '640');
  assert.equal(toMinorUnits(row.price_cents, 'vnd'), row.price_cents);
  assert.equal(toMajorUnits(row.price_cents, 'vnd'), row.price_cents);
}
assert.equal(rows.reduce((n, p) => n + p.stock, 0), 49);
assert.equal(rows.reduce((n, p) => n + p.stock * p.price_cents, 0), 8350000);
assert.equal(db.prepare('PRAGMA foreign_key_check').all().length, 0);
assert.equal(currencyDecimals('vnd'), 0);
assert.equal(formatMoney(250000, 'vnd').replace(/\s/g, ' '), '250.000 ₫');
assert.equal(toMinorUnits(19.99, 'usd'), 1999);
assert.equal(mediaUrl('media/real.jpg'), '/images/media/real.jpg');
assert.equal(mediaUrl('media/real.jpg', 'https://images.example.com'), 'https://images.example.com/media/real.jpg');
db.close();
console.log('Catalog, VND, media URL checks PASS (no network or Cloudflare resources used)');
