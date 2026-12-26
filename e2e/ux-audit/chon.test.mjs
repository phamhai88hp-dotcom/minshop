// node --test e2e/ux-audit/chon.test.mjs   (chạy ở gốc repo)
// Hải's three examples (18/12/2026) plus the edges: docs only, security-sensitive files.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { importGraph, select } from './chon.mjs';

const graph = importGraph(process.cwd());
const read = (p) => readFileSync(p, 'utf8');
const pick = (changes, body) => { const r = select(changes, graph, body); return { ...r, list: [...r.suites].sort().join(',') }; };

const LIST = 'src/pages/admin/products/index.astro';
const KHO = 'src/pages/admin/inventory.astro';

test('đổi tên cột → chỉ điện thoại + máy tính, chỉ trang Sản phẩm', () => {
  const before = read(LIST);
  const after = before.replaceAll('Thao tác', 'Sửa'); // column header text only
  assert.notEqual(before, after);
  const r = pick([{ path: LIST, before, after }]);
  assert.equal(r.list, 'desktop,phone');
  assert.deepEqual([...r.pages], ['/admin/products']);
});

test('thêm cột → điện thoại, máy tính, thẩm mỹ', () => {
  const before = read(LIST);
  const after = before.replace('<th class="py-3 text-right font-normal">Thao tác</th>', '<th class="py-3 pr-4 font-normal">Ghi chú</th>\n<th class="py-3 text-right font-normal">Thao tác</th>');
  assert.notEqual(before, after);
  const r = pick([{ path: LIST, before, after }]);
  assert.equal(r.list, 'aesthetic,desktop,phone');
});

test('thêm tính năng kho → điện thoại, máy tính, thẩm mỹ, chức năng (kho), hiệu quả', () => {
  const before = read(KHO);
  const after = before.replace(/^---\n/, "---\nconst ngayKiem = new Date().toISOString().slice(0, 10);\n")
    .replace('<table class="w-full text-left text-sm" data-stock-table>', '<p class="text-sm text-muted">{ngayKiem}</p><table class="w-full text-left text-sm" data-stock-table>');
  const r = pick([{ path: KHO, before, after }, { path: 'src/features/nt-inventory-new.ts', before: null, after: 'export const x = 1;' }]);
  for (const s of ['phone', 'desktop', 'aesthetic', 'function', 'code']) assert.ok(r.suites.has(s), s);
  assert.ok(r.tasks.has('kho'));
  assert.ok(!r.suites.has('bugs'), 'bug chạy hằng ngày, không chạy trên PR');
});

test('chỉ tài liệu → không chạy gì', () => {
  assert.equal(pick([{ path: 'docs/a.md', before: 'a', after: 'b' }, { path: 'README.md', before: 'a', after: 'b' }]).list, '');
});

test('đụng đăng nhập / API / CSDL → có 6b tấn công giả lập', () => {
  const s = 'src/features/auth/session.ts';
  const before = read(s);
  assert.ok(pick([{ path: s, before, after: before + '\nexport const extra = 1;\n' }]).suites.has('attack'));
  assert.ok(pick([{ path: 'migrations/0099_x.sql', before: null, after: 'SELECT 1;' }]).suites.has('attack'));
});

test('sửa chính bộ kiểm thử → chạy đủ; mô tả PR chỉ được thêm', () => {
  assert.equal(pick([{ path: 'e2e/ux-audit/audit.mjs', before: 'a', after: 'b' }]).pages, null);
  const before = read(LIST);
  const r = pick([{ path: LIST, before, after: before.replaceAll('Thao tác', 'Sửa') }], 'Kiểm thử thêm: thẩm mỹ');
  assert.equal(r.list, 'aesthetic,desktop,phone');
});

test('chỉ sửa bộ kiểm thử chung (dự án khác dùng) → không chấm lại shop', () => {
  const r = pick([{ path: 'e2e/kiem-thu-chung/web.mjs', before: 'a', after: 'b' }]);
  assert.equal(r.list, '');
});
