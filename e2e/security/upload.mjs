// Round 2 add-on (Hải 18/12/2026): malicious file uploads on the ISOLATED local store.
// Every place a staff member can send a file: Thư viện ảnh (/api/admin/media), ảnh
// sản phẩm, and "Nhập đơn ngoài" evidence. A file must be refused unless its BYTES
// are really the image it claims to be, and anything stored must come back in a way
// a browser will never run as a web page.
import { OWNER_PW, STAFF_PW as PW, d1, login, rec, req, randomIp as ip } from './lib.mjs';

// Smallest real images (1×1) — the "good" baseline.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const HTML = Buffer.from('<!doctype html><html><body><script>alert(document.cookie)</script></body></html>');
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><script>alert(2)</script></svg>');
const EVIL_NAME = '"><img src=x onerror=alert(1)>.png';

function upload(cookie, files) {
  const fd = new FormData();
  for (const f of files) fd.append('files', new Blob([f.bytes], { type: f.type }), f.name);
  return req('/api/admin/media', { method: 'POST', cookie, raw: fd, headers: { accept: 'application/json' } });
}
const one = (cookie, name, type, bytes) => upload(cookie, [{ name, type, bytes }]);
const keyOf = (r) => { try { return JSON.parse(r.text).media?.[0]?.imageKey ?? null; } catch { return null; } };
const mediaCount = () => Number(d1('SELECT COUNT(*) AS n FROM media')[0].n);

export async function runUploads() {
  const owner = (await login('admin', OWNER_PW, ip())).cookie;
  const none = (await login('none', PW, ip())).cookie;

  // ---------- Ai được tải ----------
  rec('tải file', 'Chưa đăng nhập không tải được ảnh', (await one(null, 'a.png', 'image/png', PNG)).status === 401);
  rec('tải file', 'Nhân viên không có quyền Ảnh không tải được', (await one(none, 'a.png', 'image/png', PNG)).status === 403);

  // ---------- File giả ảnh ----------
  const before = mediaCount();
  const html = await one(owner, 'anh.png', 'image/png', HTML);
  rec('tải file', 'Trang web (HTML) đội lốt ảnh PNG bị từ chối', html.status === 400, 'mã ' + html.status);
  const svg = await one(owner, 'logo.svg', 'image/svg+xml', SVG);
  rec('tải file', 'Ảnh SVG chứa mã chạy bị từ chối', svg.status === 400, 'mã ' + svg.status);
  const svgAsPng = await one(owner, 'logo.png', 'image/png', SVG);
  rec('tải file', 'SVG chứa mã đổi đuôi thành .png bị từ chối', svgAsPng.status === 400, 'mã ' + svgAsPng.status);
  const jpgAsPng = await one(owner, 'a.jpg', 'image/jpeg', PNG);
  rec('tải file', 'Ảnh khai sai loại (PNG khai là JPEG) bị từ chối', jpgAsPng.status === 400, 'mã ' + jpgAsPng.status);
  const exe = await one(owner, 'setup.exe.gif', 'image/gif', Buffer.concat([Buffer.from('MZ\x90\x00'), Buffer.alloc(200)]));
  rec('tải file', 'File chạy (.exe) đổi tên thành .gif bị từ chối', exe.status === 400, 'mã ' + exe.status);
  const big = await one(owner, 'to.png', 'image/png', Buffer.concat([PNG, Buffer.alloc(6 * 1024 * 1024)]));
  rec('tải file', 'Ảnh quá 5 MB bị từ chối', big.status === 400 || big.status === 413, 'mã ' + big.status);
  const vid = await one(owner, 'clip.mp4', 'video/mp4', Buffer.alloc(1000));
  rec('tải file', 'Video không lọt vào kho ảnh web', vid.status === 400, 'mã ' + vid.status);
  // A batch with one bad file must store nothing (no half-uploaded batch).
  const mixed = await upload(owner, [{ name: 'tot.png', type: 'image/png', bytes: PNG }, { name: 'xau.png', type: 'image/png', bytes: HTML }]);
  rec('tải file', 'Một file xấu trong lô → cả lô không lưu gì', mixed.status === 400 && mediaCount() === before, `mã ${mixed.status}, thêm ${mediaCount() - before} file`);

  // ---------- File thật nhưng tên độc ----------
  const ok = await one(owner, EVIL_NAME, 'image/png', PNG);
  const key = keyOf(ok);
  rec('tải file', 'Ảnh thật vẫn tải được bình thường', ok.status === 200 && !!key, 'mã ' + ok.status);
  rec('tải file', 'Tên file lưu trên kho là mã ngẫu nhiên (không dùng tên người gửi)', /^media\/[0-9a-f]{20}\.png$/.test(key ?? ''), key ?? '');
  const trav = keyOf(await one(owner, '../../../etc/passwd.png', 'image/png', PNG));
  rec('tải file', 'Tên file "../../" không thoát khỏi thư mục ảnh', /^media\/[0-9a-f]{20}\.png$/.test(trav ?? ''), trav ?? '');
  if (key) {
    const img = await req('/' + 'images/' + key);
    rec('tải file', 'Ảnh trả về đúng loại ảnh + cấm trình duyệt đoán loại (nosniff)',
      img.status === 200 && /^image\/png/.test(img.headers.get('content-type') ?? '') && img.headers.get('x-content-type-options') === 'nosniff',
      `${img.headers.get('content-type')} / ${img.headers.get('x-content-type-options')}`);
  }
  const lib = await req('/admin/media', { cookie: owner });
  // The name may appear inside a quoted alt/title attribute (harmless text there);
  // it must never appear as a real tag in the page.
  const asTag = [...lib.text.matchAll(/<img src=x onerror/g)].filter((m) => {
    const before = lib.text.slice(0, m.index);
    return !/\s(alt|title)="[^"]*$/.test(before);
  }).length;
  rec('tải file', 'Tên file độc hiện trong Thư viện ảnh dưới dạng chữ, không thành mã', lib.status === 200 && asTag === 0, `mã ${lib.status}, ${asTag} chỗ thành thẻ`);

  // ---------- Ảnh sản phẩm (đường tải riêng) ----------
  const fd = new FormData();
  for (const [k, v] of Object.entries({ name: 'Bình thử tải file', price: '100000', currency: 'vnd', sku: 'SECUP1', technique: 'unknown' })) fd.append(k, v);
  fd.append('image', new Blob([HTML], { type: 'image/png' }), 'anh.png');
  const prodBefore = mediaCount();
  const prod = await req('/api/admin/products', { method: 'POST', cookie: owner, raw: fd });
  rec('tải file', 'Thêm sản phẩm kèm HTML đội lốt ảnh → bị từ chối, không lưu', mediaCount() === prodBefore && /error=/.test(prod.location), `mã ${prod.status}`);

  // ---------- Bằng chứng "Nhập đơn ngoài" ----------
  const ev = new FormData();
  ev.append('payload', JSON.stringify({ kind: 'image', orders: [{ channel: 'zalo', name: 'Khách thử bảo mật', lines: [{ text: 'Bình thử', qty: 1, price: 1000, skip_stock: true }] }] }));
  ev.append('file', new Blob([HTML], { type: 'text/html' }), 'bang-chung.html');
  const saved = await req('/api/admin/orders/external/save', { method: 'POST', cookie: owner, raw: ev });
  const row = saved.status === 200 ? d1("SELECT evidence_key FROM nt_external_orders WHERE evidence_name='bang-chung.html' ORDER BY rowid DESC LIMIT 1")[0] : null;
  if (row?.evidence_key) {
    const r = await req('/api/admin/orders/external/evidence?key=' + encodeURIComponent(row.evidence_key), { cookie: owner });
    const ct = r.headers.get('content-type') ?? '';
    rec('tải file', 'Bằng chứng là trang web (HTML) chỉ tải về, không mở thành trang',
      !/html/i.test(ct) && /attachment/.test(r.headers.get('content-disposition') ?? '') && r.headers.get('x-content-type-options') === 'nosniff' && /default-src 'none'/.test(r.headers.get('content-security-policy') ?? ''),
      `${ct} / ${r.headers.get('content-disposition')}`);
    const anon = await req('/api/admin/orders/external/evidence?key=' + encodeURIComponent(row.evidence_key));
    rec('tải file', 'Người ngoài không mở được file bằng chứng', anon.status === 401, 'mã ' + anon.status);
  } else {
    rec('tải file', 'Bằng chứng là trang web (HTML) chỉ tải về, không mở thành trang', false, `không lưu được đơn thử: ${saved.status} ${saved.text.slice(0, 120)}`);
  }
}
