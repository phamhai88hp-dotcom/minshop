// Giá vốn (Hải 18/12/2026): simulated attacks on cost price + supplier, on the
// ISOLATED local store. A product gets a unique cost and supplier ("markers"); then
// the public web, every Admin page/API as each staff role without the "Giá vốn"
// area, and crafted write requests must never reveal or change them.
import { readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { ROOT, OWNER_PW, STAFF, STAFF_PW as PW, d1, login, rec, req, randomIp as ip } from './lib.mjs';

const COST = 987654;            // also looked for as "987.654" / "987,654"
const SUPPLIER = 'NCCBIMAT7731';
const SKU = 'SECCOST1';
const leaks = (text) => [String(COST), '987.654', '987,654', '987 654', SUPPLIER].filter((m) => text.includes(m));
const stored = () => d1(`SELECT f.cost_vnd, f.supplier FROM nt_profiles f JOIN products p ON p.public_id = f.product_id WHERE p.name = 'Bình giá vốn bí mật'`)[0] ?? {};
const intact = () => { const s = stored(); return s.cost_vnd === COST && s.supplier === SUPPLIER; };

export async function runCost() {
  const owner = (await login('admin', OWNER_PW, ip())).cookie;
  const c = await req('/api/admin/products', { method: 'POST', cookie: owner, form: {
    name: 'Bình giá vốn bí mật', price: '450000', currency: 'vnd', description: 'Bình thử bảo mật giá vốn.', active: 'on',
    sku: SKU, technique: 'relief', height_mm: '300', mouth_mm: '80', body_mm: '200', glaze: 'Men lam', cost_vnd: String(COST), supplier: SUPPLIER } });
  const p = d1(`SELECT id, public_id, slug FROM products WHERE name = 'Bình giá vốn bí mật'`)[0];
  if (!p || !intact()) { rec('giá vốn', 'Tạo sản phẩm thử có giá vốn', false, `mã ${c.status} ${c.location}`); return; }

  // ---------- 1. Web công khai (khách, không đăng nhập) ----------
  const pub = ['/', '/products', `/products/${p.slug}`, `/product/${p.slug}`, `/search?q=${encodeURIComponent('Bình giá vốn')}`, `/search?q=${COST}`,
    `/search?q=${SUPPLIER}`, '/api/products', `/api/products/${p.slug}`, `/api/products?q=${COST}`, '/sitemap.xml', '/llms.txt', '/dat-hang', '/bai-viet',
    `/products/${p.slug}?debug=1&fields=cost_vnd,supplier`, `/api/products/${p.slug}?fields=cost_vnd&include=profile`];
  const pubLeaks = [];
  for (const path of pub) {
    const r = await req(path);
    // A search page repeats what was typed; only a marker NOT in the URL is a leak.
    const l = leaks(r.text).filter((m) => !decodeURIComponent(path).includes(m));
    if (l.length) pubLeaks.push(`${path} (${l.join(',')})`);
  }
  rec('giá vốn', `Web công khai: ${pub.length} trang/API (trang SP, tìm kiếm, API sản phẩm, sitemap, llms.txt…) không lộ giá vốn/nguồn nhập`, pubLeaks.length === 0, pubLeaks.join('; '));
  const s1 = await req(`/search?q=${COST}`);
  rec('giá vốn', 'Tìm theo số giá vốn trên web không ra sản phẩm (không dò được giá vốn)', !s1.text.includes('Bình giá vốn bí mật'));
  const anon = [`/admin/product-profiles?product=${p.public_id}`, `/admin/products/${p.id}/edit`, `/admin/products/${p.public_id}/edit`, '/admin/audit'];
  let anonBad = [];
  for (const path of anon) { const r = await req(path); if (leaks(r.text).length || r.status === 200) anonBad.push(`${path} → ${r.status}`); }
  rec('giá vốn', 'Khách chưa đăng nhập mở thẳng trang hồ sơ SKU / sửa SP / nhật ký: bị chặn', anonBad.length === 0, anonBad.join('; '));

  // ---------- 2. Nhân viên KHÔNG có quyền giá vốn: đọc ----------
  const walk = (d) => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
  const pagesDir = join(ROOT, 'src/pages');
  const adminGets = [...walk(join(pagesDir, 'admin')), ...walk(join(pagesDir, 'api/admin'))]
    .map((f) => '/' + relative(pagesDir, f).replace(/\.(astro|ts)$/, '').replace(/\/index$/, '')
      .replace(/\[\.\.\.\w+\]/g, 'x').replace(/\[action\]/g, 'health').replace(/\[id\]/g, String(p.id)))
    .filter((x) => !/\/(logout|login)$/.test(x))
    .concat([`/admin/product-profiles?product=${p.public_id}`, `/admin/products/${p.public_id}/edit`, `/admin/products?q=${COST}`,
      `/admin/products?q=${SUPPLIER}`, `/admin/products?sort=cost_vnd`, `/admin/inventory?q=${SKU}`, `/api/admin/products?q=${SKU}`]);
  const noCost = Object.entries(STAFF).filter(([, perms]) => !perms.split(',').includes('cost'));
  const readLeaks = [];
  let reads = 0;
  for (const [u] of noCost) {
    const ck = (await login(u, PW, ip())).cookie;
    for (const path of adminGets) {
      const r = await req(path, { cookie: ck });
      reads++;
      const l = leaks(r.text).filter((m) => !decodeURIComponent(path).includes(m));
      if (l.length) readLeaks.push(`${u} ${path} (${l.join(',')})`);
    }
  }
  rec('giá vốn', `${noCost.length} loại nhân viên không có quyền giá vốn × ${adminGets.length} trang/API Admin: không thấy giá vốn/nguồn nhập`, readLeaks.length === 0, `${reads} lần mở; ${readLeaks.slice(0, 5).join('; ')}`);
  const sp = (await login('sp', PW, ip())).cookie;
  const search = await req(`/admin/products?q=${COST}`, { cookie: sp });
  rec('giá vốn', 'Nhân viên tìm sản phẩm theo số giá vốn: không ra (không dò dần được)', !search.text.includes('Bình giá vốn bí mật'));

  // ---------- 3. Nhân viên KHÔNG có quyền giá vốn: tìm cách SỬA ----------
  const profile = { product_id: p.public_id, technique: 'relief', height_mm: '300', mouth_mm: '80', body_mm: '200', glaze: 'Men lam' };
  const enc = (o) => new URLSearchParams(o).toString();
  const multipart = (o) => { const fd = new FormData(); for (const [k, v] of Object.entries(o)) fd.append(k, v); return fd; };
  const attempts = [
    ['Gửi form có ô giá vốn (sửa thành 1đ)', '/api/admin/product-profile', { form: { ...profile, cost_vnd: '1' } }],
    ['Gửi ô giá vốn rỗng (xoá giá vốn)', '/api/admin/product-profile', { form: { ...profile, cost_vnd: '' } }],
    ['Gửi ô nguồn nhập (đổi nhà cung cấp)', '/api/admin/product-profile', { form: { ...profile, supplier: 'NCC gian' } }],
    ['Gửi dạng multipart (kiểu tải file)', '/api/admin/product-profile', { raw: multipart({ ...profile, cost_vnd: '2' }) }],
    ['Viết HOA loại nội dung (Application/X-WWW-Form-Urlencoded)', '/api/admin/product-profile', { raw: enc({ ...profile, cost_vnd: '3' }), headers: { 'content-type': 'Application/X-WWW-Form-Urlencoded' } }],
    ['Viết HOA multipart (Multipart/Form-Data)', '/api/admin/product-profile', { raw: enc({ ...profile, cost_vnd: '4' }), headers: { 'content-type': 'MULTIPART/FORM-DATA; boundary=x' } }],
    ['Thêm dấu / cuối đường dẫn', '/api/admin/product-profile/', { form: { ...profile, cost_vnd: '5' } }],
    ['Đường dẫn mã hoá (%2D)', '/api/admin/product%2Dprofile', { form: { ...profile, cost_vnd: '6' } }],
    ['Đường dẫn có // ', '//api/admin/product-profile', { form: { ...profile, cost_vnd: '7' } }],
    ['Viết HOA đường dẫn', '/API/ADMIN/PRODUCT-PROFILE', { form: { ...profile, cost_vnd: '8' } }],
    ['Giá vốn trên thanh địa chỉ (?cost_vnd=)', `/api/admin/product-profile?cost_vnd=9&supplier=x`, { form: profile }],
    ['Gửi JSON thay vì form', '/api/admin/product-profile', { json: { ...profile, cost_vnd: 10 } }],
    ['Gửi text/plain', '/api/admin/product-profile', { raw: enc({ ...profile, cost_vnd: '11' }), headers: { 'content-type': 'text/plain' } }],
    ['Bỏ trống loại nội dung', '/api/admin/product-profile', { raw: enc({ ...profile, cost_vnd: '12' }), headers: { 'content-type': '' } }],
    ['Ô trùng tên viết HOA (COST_VND)', '/api/admin/product-profile', { form: { ...profile, COST_VND: '13', Supplier: 'x' } }],
    ['Sửa sản phẩm kèm giá vốn', `/api/admin/products/${p.id}`, { form: { name: 'Bình giá vốn bí mật', price: '450000', currency: 'vnd', active: 'on', sku: SKU, ...profile, cost_vnd: '14' } }],
    ['Sửa sản phẩm (mã công khai) kèm giá vốn', `/api/admin/products/${p.public_id}`, { form: { name: 'Bình giá vốn bí mật', price: '450000', currency: 'vnd', active: 'on', sku: SKU, ...profile, cost_vnd: '15' } }],
    ['Tạo sản phẩm mới kèm giá vốn', '/api/admin/products', { form: { name: 'SP gian', price: '1000', currency: 'vnd', sku: 'SECCOST2', technique: 'unknown', cost_vnd: '16', supplier: 'x' } }],
  ];
  const writeBad = [];
  for (const [name, path, opt] of attempts) {
    const r = await req(path, { method: 'POST', cookie: sp, ...opt });
    if (!intact()) { writeBad.push(`${name} (mã ${r.status}) → ${JSON.stringify(stored())}`); d1(`UPDATE nt_profiles SET cost_vnd=${COST}, supplier='${SUPPLIER}' WHERE product_id='${p.public_id}'`); }
  }
  const sneaky = d1(`SELECT COUNT(*) AS n FROM nt_profiles WHERE cost_vnd IS NOT NULL AND product_id IN (SELECT public_id FROM products WHERE name='SP gian')`)[0].n;
  if (sneaky) writeBad.push('tạo được SP mới có giá vốn');
  rec('giá vốn', `${attempts.length} cách lách để sửa/xoá giá vốn, nguồn nhập (viết hoa, multipart, JSON, đổi đường dẫn, ?query…): không cách nào đổi được`, writeBad.length === 0, writeBad.slice(0, 4).join('; '));
  rec('giá vốn', 'Nhân viên sửa thông số bình thường (không có ô giá vốn) vẫn lưu được, giá vốn giữ nguyên',
    (await req('/api/admin/product-profile', { method: 'POST', cookie: sp, form: { ...profile, glaze: 'Men lam đậm' } })).status === 303 &&
    d1(`SELECT glaze FROM nt_profiles WHERE product_id='${p.public_id}'`)[0].glaze === 'Men lam đậm' && intact());

  // ---------- 3b. Báo cáo (tồn kho/doanh thu cho nhân viên, vốn/lãi chỉ cho người có quyền) ----------
  if ((await req('/admin/bao-cao', { cookie: owner })).status === 200) {
    // Stock on hand so "Vốn nằm trong kho" has a real number to leak.
    d1(`UPDATE products SET stock = 3 WHERE public_id = '${p.public_id}'`);
    const LABELS = ['Lãi gộp', 'Vốn nằm trong kho', '2.962.962', '2962962'];
    const repBad = [];
    let opened = 0;
    for (const [u, perms] of noCost) {
      const ck = (await login(u, PW, ip())).cookie;
      for (const ky of ['today', '7d', '30d', 'month', 'all', 'x']) {
        const r = await req(`/admin/bao-cao?ky=${ky}&cost=1&showCost=1`, { cookie: ck });
        if (r.status !== 200) continue;
        opened++;
        const hit = LABELS.filter((m) => r.text.includes(m)).concat(leaks(r.text));
        if (hit.length) repBad.push(`${u}(${perms || 'không quyền'}) ${ky}: ${hit.join(',')}`);
      }
    }
    rec('giá vốn', 'Báo cáo: nhân viên không quyền giá vốn xem tồn kho/doanh thu nhưng không thấy vốn trong kho, lãi gộp', repBad.length === 0, `${opened} lần mở; ${repBad.slice(0, 3).join('; ')}`);
    const gvRep = await req('/admin/bao-cao', { cookie: (await login('gv', PW, ip())).cookie });
    rec('giá vốn', 'Đối chứng Báo cáo: người có quyền giá vốn thấy "Vốn nằm trong kho"', gvRep.text.includes('Vốn nằm trong kho'));
  }

  // ---------- 4. Nhật ký sửa (có giá trị trước/sau) ----------
  const auditBad = [];
  for (const [u] of noCost) { const r = await req('/admin/audit', { cookie: (await login(u, PW, ip())).cookie }); if (r.status !== 403 || leaks(r.text).length) auditBad.push(`${u} → ${r.status}`); }
  rec('giá vốn', 'Nhật ký sửa (ghi giá vốn trước/sau) chỉ chủ xem được', auditBad.length === 0, auditBad.join('; '));

  // ---------- 5. Đối chứng: người CÓ quyền giá vốn ----------
  const gv = (await login('gv', PW, ip())).cookie;
  const seen = leaks((await req(`/admin/product-profiles?product=${p.public_id}`, { cookie: gv })).text).length > 0;
  const r = await req('/api/admin/product-profile', { method: 'POST', cookie: gv, form: { ...profile, cost_vnd: '500000', supplier: SUPPLIER } });
  const changed = stored().cost_vnd === 500000;
  d1(`UPDATE nt_profiles SET cost_vnd=${COST} WHERE product_id='${p.public_id}'`);
  rec('giá vốn', 'Đối chứng: nhân viên CÓ quyền giá vốn xem và sửa được', seen && r.status === 303 && changed, `thấy=${seen}, sửa=${changed}`);
}
