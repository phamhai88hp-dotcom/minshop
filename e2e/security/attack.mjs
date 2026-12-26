// Round 2/3: simulated attacks on the ISOLATED local store (see run.mjs).
import { B, OWNER_PW, STAFF_PW as PW, TAKEOVER_PW, d1, login, rec, req, randomIp as ip, sleep } from './lib.mjs';
const XSS = '"><img src=x onerror=alert(1)><script>alert(2)</script>';
const idOf = (u) => String(d1(`SELECT id FROM admin_users WHERE username='${u}'`)[0].id);

export async function runAttacks() {
const owner = (await login('admin', OWNER_PW, ip())).cookie;
const sp = (await login('sp', PW, ip())).cookie;
const nv = (await login('nv', PW, ip())).cookie;
// Sản phẩm thử có tên/mô tả độc (dùng cho phần giá vốn và XSS).
  const c = await req('/api/admin/products', { method:'POST', cookie: owner, form: { name:'Bình thử ' + XSS, price:'100000', currency:'vnd', description:'Mô tả <script>alert(3)</script> [x](javascript:alert(4))', active:'on', sku:'SECXSS1', technique:'unknown' } });

// ---------- A. Chiếm phiên ----------
{
  const L = await login('sp', PW, ip());
  rec('phiên', 'Cookie phiên có HttpOnly + SameSite=Lax', /HttpOnly/i.test(L.raw) && /SameSite=Lax/i.test(L.raw), L.raw.replace(/=[^;]+/, '=…'));
  const tok = L.cookie.split('=')[1]; const p = tok.split('.');
  const t1 = [p[0], String(Number(p[1]) + 9e6), ...p.slice(2)].join('.');
  rec('phiên', 'Sửa hạn phiên (kéo dài) bị từ chối', (await req('/api/admin/products', { cookie: 'admin_session=' + t1 })).status === 401);
  const t2 = [p[0], p[1], idOf('gv'), ...p.slice(3)].join('.');
  rec('phiên', 'Đổi mã nhân viên trong phiên (sp → gv có giá vốn) bị từ chối', (await req('/api/admin/products', { cookie: 'admin_session=' + t2 })).status === 401);
  const fake = 'v1.' + (Math.floor(Date.now()/1000) + 3600) + '.0000000000000000.' + '0'.repeat(64);
  rec('phiên', 'Phiên chủ cửa hàng giả mạo bị từ chối', (await req('/api/admin/products', { cookie: 'admin_session=' + fake })).status === 401);
  const exp = [p[0], String(Math.floor(Date.now()/1000) - 10), ...p.slice(2)].join('.');
  rec('phiên', 'Phiên hết hạn bị từ chối', (await req('/api/admin/products', { cookie: 'admin_session=' + exp })).status === 401);
  rec('phiên', 'Cookie nhập lậu qua header X-Forwarded/Access không vượt được', (await req('/api/admin/products', { headers: { 'cf-access-jwt-assertion': 'eyJhbGciOiJub25lIn0.e30.' } })).status === 401);
  // Đăng xuất rồi dùng lại cookie cũ (kẻ gian đã chép trộm cookie)
  await sleep(1100); // phiên mới khác giây → khác chữ ký
  const L2 = await login('sp', PW, ip());
  await req('/admin/logout', { cookie: L2.cookie });
  const reuse = await req('/api/admin/products', { cookie: L2.cookie });
  rec('phiên', 'Cookie bị chép trộm hết hiệu lực sau khi bấm Đăng xuất', reuse.status === 401, 'mã trả về ' + reuse.status);
}

// ---------- B. Truy cập API sai quyền / leo thang ----------
{
  // nv (Quản lý nhân viên) đặt lại mật khẩu của gv (có Giá vốn) rồi đăng nhập thay
  const r = await req('/admin/users', { method:'POST', cookie: nv, form: { _action:'password', user_id: idOf('gv'), password: TAKEOVER_PW } });
  const take = await login('gv', TAKEOVER_PW, ip());
  rec('quyền', 'Nhân viên "Quản lý nhân viên" KHÔNG đổi được mật khẩu người có nhiều quyền hơn', !take.cookie, take.cookie ? 'đổi được và đăng nhập thay gv (có quyền Giá vốn)' : '');
  if (take.cookie) await req('/admin/users', { method:'POST', cookie: owner, form: { _action:'password', user_id: idOf('gv'), password: PW } });
  // nv khoá tài khoản người khác có nhiều quyền hơn
  const upd = await req('/admin/users', { method:'POST', cookie: nv, form: { _action:'update', user_id: idOf('kho'), display_name:'kho' } }); // không gửi active=1 → khoá
  const k = await login('kho', PW, ip());
  rec('quyền', 'Nhân viên "Quản lý nhân viên" KHÔNG khoá được người có quyền mình không có', !!k.cookie, k.cookie ? '' : 'khoá được tài khoản kho');
  if (!k.cookie) await req('/admin/users', { method:'POST', cookie: owner, form: { _action:'update', user_id: idOf('kho'), display_name:'kho', active:'1', perm:'inventory' } });
  // nv tự cấp quyền giá vốn cho người khác
  await req('/admin/users', { method:'POST', cookie: nv, form: { _action:'update', user_id: idOf('none'), display_name:'none', active:'1', perm:'cost' } });
  const none = (await login('none', PW, ip())).cookie;
  rec('quyền', 'Nhân viên "Quản lý nhân viên" không cấp được quyền mình không có', (await req('/admin/product-profiles', { cookie: none })).status === 403);
  // sp (Sản phẩm, không có Giá vốn) gửi giá vốn
  const prod = await req('/api/admin/product-profile', { method:'POST', cookie: sp, form: { product_id:'x', cost_vnd:'123' } });
  rec('quyền', 'Nhân viên không có quyền Giá vốn gửi giá vốn → bị chặn', prod.status === 403);
  const [pr] = d1("SELECT s.item_id AS id FROM nt_skus s WHERE s.sku='SECXSS1'");
  if (pr) {
    await req('/api/admin/product-profile', { method:'POST', cookie: owner, form: { product_id: pr.id, technique:'unknown', cost_vnd:'500000', supplier:'Lò Bát Tràng' } });
    const wipe = await req('/api/admin/product-profile', { method:'POST', cookie: sp, form: { product_id: pr.id, technique:'unknown', cost_vnd:'', supplier:'' } });
    const [after] = d1(`SELECT cost_vnd, supplier FROM nt_profiles WHERE product_id='${pr.id}'`);
    rec('quyền', 'Nhân viên không có quyền Giá vốn gửi ô giá vốn RỖNG → bị chặn, giá vốn còn nguyên', wipe.status === 403 && after?.cost_vnd === 500000, `mã ${wipe.status}, giá vốn sau đó: ${after?.cost_vnd ?? 'trống'}`);
    // Báo cáo: stock is visible to Kho staff, cost and profit only with the Giá vốn area.
    const khoC = (await login('kho', PW, ip())).cookie;
    const gvC = (await login('gv', PW, ip())).cookie;
    const kb = await req('/admin/bao-cao', { cookie: khoC });
    const gb = await req('/admin/bao-cao', { cookie: gvC });
    const leak = /Vốn nằm trong kho|Lãi gộp|Chưa nhập giá vốn/.test(kb.text);
    rec('quyền', 'Báo cáo: nhân viên Kho xem được tồn kho nhưng KHÔNG thấy vốn/lãi/giá vốn', kb.status === 200 && kb.text.includes('Tồn kho và vốn') && !leak, `mã ${kb.status}${leak ? ', lộ số giá vốn' : ''}`);
    rec('quyền', 'Báo cáo: người có quyền Giá vốn thấy "Vốn nằm trong kho"', gb.status === 200 && gb.text.includes('Vốn nằm trong kho'), `mã ${gb.status}`);
    // Tính giá bán: the minimum price gives the cost away, so only the Giá vốn area.
    const priceBefore = JSON.stringify(d1(`SELECT value FROM settings WHERE key='nt_pricing'`));
    const tgKho = await req('/admin/tinh-gia', { cookie: khoC });
    const tgSp = await req('/admin/tinh-gia', { cookie: sp });
    rec('quyền', 'Tính giá bán: nhân viên Kho và Sản phẩm (không có quyền Giá vốn) không mở được', tgKho.status !== 200 && tgSp.status !== 200 && !/tối thiểu/.test(tgKho.text + tgSp.text), `mã ${tgKho.status}, ${tgSp.status}`);
    const tgPost = await req('/admin/tinh-gia', { method:'POST', cookie: sp, form: { 'web.marginPct': '0', 'web.feePct': '0' } });
    rec('quyền', 'Tính giá bán: nhân viên không có quyền Giá vốn không sửa được bảng phí', tgPost.status !== 303 && JSON.stringify(d1(`SELECT value FROM settings WHERE key='nt_pricing'`)) === priceBefore, `mã ${tgPost.status}`);
    const spEdit = await req(`/admin/products/${pr.id}/edit`, { cookie: sp });
    rec('quyền', 'Trang sửa sản phẩm: nhân viên Sản phẩm không thấy giá tối thiểu/gợi ý (lộ giá vốn)', spEdit.status === 200 && !spEdit.text.includes('nt-price-hint') && !/tối thiểu \d/.test(spEdit.text), `mã ${spEdit.status}`);
    const tgGv = await req('/admin/tinh-gia', { cookie: gvC });
    rec('quyền', 'Tính giá bán: người có quyền Giá vốn mở được', tgGv.status === 200 && tgGv.text.includes('Phí theo kênh'), `mã ${tgGv.status}`);
    // Catalogue & báo giá: products staff only; customer name and title are text, never HTML.
    const inKho = await req('/admin/in/xem?sp=' + pr.id, { cookie: khoC });
    rec('quyền', 'Catalogue & báo giá: nhân viên không có quyền Sản phẩm không mở được', inKho.status !== 200, `mã ${inKho.status}`);
    const evil = encodeURIComponent('<img src=x onerror=alert(1)>');
    const inSp = await req(`/admin/in/xem?loai=bao-gia&sp=${pr.id}&khach=${evil}&tieu_de=${evil}`, { cookie: sp });
    const inRaw = inSp.text.includes('<img src=x onerror'), inCost = inSp.text.includes('500.000');
    rec('xss', 'Báo giá: tên khách chứa mã độc được hiển thị an toàn, không lộ giá vốn', inSp.status === 200 && !inRaw && !inCost, `mã ${inSp.status}${inRaw ? ', mã độc chạy được' : ''}${inCost ? ', lộ giá vốn' : ''}`);
  } else rec('quyền', 'Thử xoá giá vốn (cần sản phẩm SECXSS1 — chạy lần 2)', false, 'chưa có sản phẩm thử');
  // QA cleanup / health với người không có quyền
  rec('quyền', 'API dọn dữ liệu kiểm thử từ chối người không có quyền Sản phẩm', (await req('/api/admin/qa/cleanup', { method:'POST', cookie: nv })).status === 403);
  rec('quyền', 'API máy xử lý AI (/api/nt-ai) từ chối khi không có khoá', (await req('/api/nt-ai/claim', { method:'POST', json:{} })).status === 401);
  rec('quyền', 'API xoá cache khi deploy từ chối chữ ký giả', (await req('/api/internal/cache-purge', { method:'POST', headers:{ authorization:'Bearer abc' } })).status === 401);
  rec('quyền', 'Webhook Telegram từ chối khi không có mã bí mật', (await req('/api/chat/telegram', { method:'POST', json:{ message:{ text:'hi' } } })).status === 403);
}

// ---------- C. CSRF ----------
{
  const evil = 'https://ke-gian.example';
  rec('csrf', 'Form từ trang lạ (Origin khác) bị chặn', (await req('/api/admin/products', { method:'POST', cookie: owner, origin: evil, form:{ name:'x' } })).status === 403);
  rec('csrf', 'Form không có Origin bị chặn', (await req('/api/admin/products', { method:'POST', cookie: owner, origin: null, form:{ name:'x' } })).status === 403);
  rec('csrf', 'Gửi text/plain từ trang lạ bị chặn', (await req('/api/admin/orders/templates', { method:'POST', cookie: owner, origin: evil, raw:'x', headers:{'content-type':'text/plain'} })).status === 403);
  rec('csrf', 'Chat web từ trang lạ bị chặn', (await req('/api/chat', { method:'POST', origin: evil, json:{ action:'start', name:'a' } })).status === 403);
}

// ---------- D. SQL Injection ----------
{
  const probes = ["' OR 1=1--", "\" OR \"1\"=\"1", "1; DROP TABLE products;--", "' UNION SELECT password_hash,1,1 FROM admin_users--"];
  let ok = true; const notes = [];
  for (const q of probes) {
    for (const path of ['/search?q=', '/api/products?q=', '/admin/orders?sort=' , '/admin/orders?q=', '/admin/products?q=', '/admin/customers?q=']) {
      const r = await req(path + encodeURIComponent(q), { cookie: owner, headers: { 'cf-connecting-ip': ip() } });
      if (r.status >= 500 || /pbkdf2\$/.test(r.text) || /SQLITE|D1_ERROR/i.test(r.text)) { ok = false; notes.push(path + ' ' + r.status); }
    }
  }
  rec('sqli', '24 lần chèn SQL vào ô tìm kiếm/lọc/sắp xếp: không lỗi 500, không lộ dữ liệu', ok, notes.join(', '));
  const st = await req('/api/admin/products', { cookie: owner });
  rec('sqli', 'Bảng sản phẩm vẫn còn sau lệnh DROP thử', (await req('/', {})).status === 200);
}

// ---------- E. XSS ----------
{
  // sản phẩm có tên/mô tả độc
  const list = await req('/products', {});
  const slug = (list.text.match(/href="\/products\/([^"?]+)"/g) || []).map(s => s.slice(16, -1)).find(s => s.startsWith('binh-thu'));
  const page = slug ? await req('/products/' + slug, {}) : { text: '' };
  const body = page.text.replace(/(content|alt|title)="[^"]*"/g, '');
  rec('xss', 'Tên + mô tả sản phẩm chứa mã độc được hiển thị an toàn trên web (ngoài thuộc tính đã thoát)', !!slug && !body.includes('<img src=x onerror') && !body.includes('<script>alert(') && !/href="javascript:/i.test(body), slug ? '' : 'không tạo được sản phẩm thử: ' + c.location);
  // chat web: tên + tin nhắn độc → admin
  const s = await req('/api/chat', { method:'POST', json:{ action:'start', name: 'Khách ' + XSS } });
  const tok = JSON.parse(s.text).token;
  await req('/api/chat', { method:'POST', json:{ action:'send', token: tok, body: 'Xin chào ' + XSS, page: '/' } });
  const adm = await req('/admin/orders/chat', { cookie: owner });
  rec('xss', 'Tin nhắn chat có mã độc hiển thị an toàn trong Admin', adm.status === 200 && !adm.text.includes('<img src=x onerror') && !adm.text.includes('<script>alert('), 'mã ' + adm.status);
  const poll = await req('/api/chat?t=' + tok + '&after=0', {});
  rec('xss', 'API chat trả về JSON (không phải HTML)', (poll.headers.get('content-type') ?? '').includes('json'));
}

// ---------- F. Spam / quá tải / AI ----------
{
  let first429 = 0;
  for (let i = 1; i <= 25; i++) { const r = await req('/api/chat', { method:'POST', json:{ action:'start', name:'Spam ' + i } }); if (r.status === 429 && !first429) first429 = i; }
  rec('spam', 'Spam mở chat: bị chặn (429) sau một số lần', first429 > 0, first429 ? 'chặn từ lần ' + first429 : 'không chặn trong 25 lần');
  const big = await req('/api/chat', { method:'POST', headers:{ 'cf-connecting-ip': ip() }, json:{ action:'send', token: 'x'.repeat(10), body: 'a'.repeat(20000) } });
  rec('spam', 'Tin chat quá dài (20 KB) bị từ chối', big.status === 413 || big.status === 400 || big.status === 429, 'mã ' + big.status);
  let s429 = 0;
  for (let i = 1; i <= 70; i++) { const r = await req('/search?q=binh' + i, {}); if (r.status === 429 && !s429) s429 = i; }
  rec('spam', 'Tìm kiếm dồn dập 70 lần/phút: bị giới hạn', s429 > 0, s429 ? 'chặn từ lần ' + s429 : 'không chặn');
  let d429 = 0;
  for (let i = 1; i <= 25; i++) { const r = await req('/dat-hang', { method:'POST', form:{ name:'Spam', phone:'09' + String(10000000 + i) } }); if (r.status === 429 && !d429) d429 = i; }
  rec('spam', 'Spam form Đặt hàng: bị giới hạn', d429 > 0, d429 ? 'chặn từ lần ' + d429 : 'không chặn');
  const huge = await req('/dat-hang', { method:'POST', headers:{ 'cf-connecting-ip': ip() }, form:{ name:'x'.repeat(30000) } });
  rec('spam', 'Form Đặt hàng 30 KB bị từ chối, không lỗi máy chủ', huge.status === 400 || huge.status === 429, 'mã ' + huge.status);
  // AI: khách vãng lai không gọi được AI
  const aiPaths = ['/api/admin/orders/analysis', '/api/admin/nt-content/draft', '/api/admin/orders/external/read', '/api/admin/nt-media/intake'];
  const anon = await Promise.all(aiPaths.map(p => req(p, { method:'POST', json:{} })));
  rec('ai', 'Khách chưa đăng nhập không gọi được tính năng AI nào', anon.every(r => r.status === 401), anon.map(r => r.status).join(','));
  const sp2 = await Promise.all(['/api/admin/orders/analysis', '/api/admin/orders/external/read'].map(p => req(p, { method:'POST', cookie: sp, json:{} })));
  rec('ai', 'Nhân viên không có quyền Đơn hàng không gọi được AI phân tích khách/đọc đơn', sp2.every(r => r.status === 403));
}

// ---------- G. Dò mật khẩu (chạy cuối vì khoá đăng nhập ~1 phút) ----------
{
  const same = [await login('admin', 'sai-mat-khau-1', '10.9.9.1'), await login('khong-ton-tai', 'sai-mat-khau-1', '10.9.9.2')];
  rec('dò mật khẩu', 'Sai tên và sai mật khẩu báo cùng một câu (không lộ tên đăng nhập có thật)', same[0].text.includes('Tên đăng nhập hoặc mật khẩu không đúng') && same[1].text.includes('Tên đăng nhập hoặc mật khẩu không đúng'));
  // The edge limiter counts 10 per fixed 60 s window. If the burst starts just before
  // a window ends, up to 10 more pass in the next window (seen in CI: lock from try 16).
  // So the rule checked is "at most 2 windows' worth (20) of 30 rapid guesses get through".
  let first = 0, through = 0; const t0 = Date.now();
  for (let i = 1; i <= 30; i++) { const r = await login('admin', 'doan-' + i, '10.66.66.66'); if (r.status === 429) { if (!first) first = i; } else through++; }
  rec('dò mật khẩu', 'Một máy dò mật khẩu: bị khoá (429) sau ~10 lần/phút', first > 0 && first <= 21 && through <= 20, first ? `khoá từ lần ${first}, lọt ${through}/30 lần` : 'không khoá trong 30 lần');
  const right = await login('admin', OWNER_PW, '10.66.66.66');
  rec('dò mật khẩu', 'Kể cả đúng mật khẩu, máy đang bị khoá vẫn không vào được', !right.cookie);
  // dò phân tán: nhiều IP cùng nhắm 1 tài khoản
  let ok = 0, blocked = 0;
  for (let i = 1; i <= 40; i++) { const r = await login('sp', 'doan-' + i, '172.16.' + i + '.9'); if (r.status === 429 || r.text.includes('tạm khoá')) blocked++; else ok++; }
  rec('dò mật khẩu', 'Dò phân tán (40 IP khác nhau cùng nhắm 1 tài khoản): bị chặn', blocked > 0, `${blocked}/40 lần bị chặn`);
  const other = await login('don', PW, '172.16.201.9');
  rec('dò mật khẩu', 'Tài khoản KHÁC không bị ảnh hưởng, vẫn đăng nhập bình thường', !!other.cookie);
  const stillIn = await req('/admin/products', { cookie: sp });
  rec('dò mật khẩu', 'Máy đang đăng nhập sẵn của tài khoản bị dò vẫn dùng bình thường', stillIn.status === 200);
  const lockedMsg = await login('sp', PW, '172.16.202.9');
  rec('dò mật khẩu', 'Trong 15 phút khoá, kể cả mật khẩu đúng cũng không vào được (kẻ dò không biết đúng/sai)', !lockedMsg.cookie && lockedMsg.text.includes('tạm khoá'));
  try { d1("UPDATE admin_login_guard SET locked_until=0, window_start=window_start-1000 WHERE username='sp'"); } catch { /* bảng chưa có (mã cũ) */ } // tua nhanh 15 phút
  const back = await login('sp', PW, '172.16.203.9');
  rec('dò mật khẩu', 'Hết 15 phút: chủ tài khoản thật đăng nhập lại được', !!back.cookie);
  try { d1("DELETE FROM admin_login_guard"); } catch { /* bảng chưa có (mã cũ) */ } // các bước sau cần đăng nhập lại
}
}
