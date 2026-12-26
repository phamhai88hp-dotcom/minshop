// Phần chấm trên web đang chạy: điện thoại, thẩm mỹ, máy tính, việc thật, tốc độ, bảo mật, bug.
// Mặc định CHỈ ĐỌC. Việc có "ghi": true trong kiem-thu.json chỉ chạy khi có --write.
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import {
  ENGLISH, ENGLISH_OK, focusCheck, measure, measureAesthetic, measureDesktop,
  score, scoreAesthetic, scoreDesktop, scoreTask, taskRunner,
} from '../ux-audit/do-trang.mjs';
import { axeSource, findSecrets, launch, loadPlaywright, median, penalty } from './lib.mjs';

// Link GET vẫn có thể làm thay đổi dữ liệu hoặc đăng xuất: không bao giờ tự mở.
const UNSAFE = /(log-?out|sign-?out|dang-?xuat|delete|remove|destroy|xoa|unsubscribe|huy|cancel|\/api\/|\.(zip|pdf|csv|xlsx?|apk|exe|mp4|png|jpe?g|webp|svg)(\?|$))/i;
const settle = (page, ms = 5000) => page.waitForLoadState('networkidle', { timeout: ms }).catch(() => {});
const avg = (xs) => (xs.length ? Math.floor(xs.reduce((a, b) => a + b, 0) / xs.length) : null);

async function pool(items, size, fn) {
  const out = []; let i = 0;
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => {
    while (i < items.length) { const n = i++; out[n] = await fn(items[n]); }
  }));
  return out;
}

async function login(ctx, base, cfg) {
  const user = process.env.KIEMTHU_USER ?? '', password = process.env.KIEMTHU_PASSWORD ?? '';
  if (!cfg.dangNhap || !password) return false;
  const l = cfg.dangNhap;
  const page = await ctx.newPage();
  await page.goto(new URL(l.trang, base).href);
  const pass = page.locator(l.oMatKhau ?? 'input[type=password]').first();
  if (user) await page.locator(l.oTen ?? 'form:has(input[type=password]) input:not([type=password]):not([type=hidden]):not([type=checkbox])').first().fill(user);
  await pass.fill(password);
  await page.locator(l.nut ?? 'form:has(input[type=password]) button[type=submit], form:has(input[type=password]) button').first().click();
  await pass.waitFor({ state: 'detached', timeout: 15000 }).catch(() => { throw new Error('đăng nhập không được (ô mật khẩu vẫn còn sau khi bấm)'); });
  await page.close();
  return true;
}

/** Đi theo link từ trang đầu. Mỗi kiểu trang (/products/abc, /products/xyz) chỉ lấy tối đa 2. */
export async function discover(ctx, base, cfg, max) {
  const origin = new URL(base).origin;
  const start = (cfg.trang?.length ? cfg.trang : ['']).map((p) => new URL(p, base).href);
  const queue = [...start], seen = new Set(), pages = [], links = new Map(), shape = new Map();
  const page = await ctx.newPage();
  while (queue.length && pages.length < max) {
    const url = queue.shift();
    const u = new URL(url);
    const key = u.origin + u.pathname + u.search + (/^#!?\//.test(u.hash) ? u.hash : '');
    if (seen.has(key)) continue;
    seen.add(key);
    if (!start.includes(url)) {
      const parts = (u.pathname + (/^#!?\//.test(u.hash) ? u.hash : '')).split('/').filter(Boolean);
      const s = parts.length > 1 ? `${parts.slice(0, -1).join('/')}/*` : `${parts.join('/')}${u.search ? '?*' : ''}`;
      if ((shape.get(s) ?? 0) >= 2) continue;
      shape.set(s, (shape.get(s) ?? 0) + 1);
    }
    const resp = await page.goto(key, { waitUntil: 'load', timeout: 30000 }).catch(() => null);
    if (!resp && !u.hash) { if (start.includes(url)) pages.push({ url: key, path: u.pathname + u.search + u.hash }); continue; }
    if (resp && !/html/.test(resp.headers()['content-type'] ?? 'html')) continue;
    // Trang hỏng đã tính ở phần Bug (link hỏng), không chấm giao diện của trang báo lỗi.
    if (resp && resp.status() >= 400 && !start.includes(url)) continue;
    if (new URL(page.url()).origin !== origin) continue;
    await settle(page, 3000);
    pages.push({ url: key, path: u.pathname + u.search + u.hash, title: (await page.title().catch(() => '')).slice(0, 60) });
    for (const h of await page.$$eval('a[href]', (as) => as.filter((a) => !a.hasAttribute('download')).map((a) => a.href)).catch(() => [])) {
      let l; try { l = new URL(h); } catch { continue; }
      if (l.origin !== origin || UNSAFE.test(l.pathname + l.search) || (cfg.boQua ?? []).some((x) => l.pathname.startsWith(x))) continue;
      const clean = l.origin + l.pathname + l.search + (/^#!?\//.test(l.hash) ? l.hash : '');
      if (!links.has(clean)) links.set(clean, u.pathname);
      queue.push(clean);
    }
  }
  await page.close();
  return { pages, links };
}

/** Đếm số màu nền/chữ thật sự dùng: web khác không có bộ màu gốm để so. */
function countColors() {
  const s = new Set();
  for (const el of document.querySelectorAll('body *')) {
    const r = el.getBoundingClientRect(); if (!r.width || !r.height) continue;
    const st = getComputedStyle(el);
    if (st.backgroundColor !== 'rgba(0, 0, 0, 0)') s.add(st.backgroundColor);
    if ([...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) s.add(st.color);
  }
  return s.size;
}
const meta = () => {
  const c = (q) => document.querySelector(q)?.getAttribute('content')?.trim();
  return {
    lang: document.documentElement.lang, title: document.title.trim(), viewport: Boolean(c('meta[name=viewport]')),
    description: Boolean(c('meta[name=description]')), ogImage: Boolean(c('meta[property="og:image"]')),
    lazy: [...document.images].filter((i) => i.complete && !i.naturalWidth && i.getAttribute('src') && i.loading !== 'lazy').map((i) => i.src.split('/').pop().slice(0, 50)).slice(0, 5),
  };
};

async function auditPage(ctx, p, device, kind, out, cfg) {
  const page = await ctx.newPage();
  const errors = [];
  const origin = new URL(p.url).origin;
  page.on('pageerror', (e) => errors.push(e.message.slice(0, 120)));
  page.on('console', (m) => { if (m.type() === 'error' && !/favicon|Failed to load resource/.test(m.text())) errors.push(m.text().slice(0, 120)); });
  page.on('response', (r) => { if (r.status() >= 400 && r.url().startsWith(origin) && !/favicon/.test(r.url())) errors.push(`${r.status()} ${new URL(r.url()).pathname}`); });
  const m = { device, path: p.path, title: p.title || p.path };
  try {
    const t0 = Date.now();
    const resp = await page.goto(p.url, { waitUntil: 'load', timeout: 30000 });
    if (resp && resp.status() >= 400) throw new Error(`HTTP ${resp.status()}`);
    m.loadMs = Date.now() - t0;
    await settle(page);
    // Đo khi hiệu ứng hiện dần đã xong, nếu không chữ mờ giữa chừng bị báo nhầm.
    await page.evaluate(() => document.getAnimations().forEach((a) => { try { a.finish(); } catch { /* vô hạn */ } })).catch(() => {});
    m.meta = await page.evaluate(meta);
    if ((cfg.ngonNgu ?? m.meta.lang).toLowerCase().startsWith('vi')) {
      await page.evaluate(({ en, ok }) => { window.__ENGLISH = new RegExp(en, 'i'); window.__ENGLISH_OK = new RegExp(ok, 'g'); }, { en: ENGLISH.source, ok: ENGLISH_OK.source });
    } else await page.evaluate(() => { window.__ENGLISH_OK = /(?!)/g; });
    Object.assign(m, await page.evaluate(measure));
    m.aesthetic = { ...(await page.evaluate(measureAesthetic)), offTone: [], offPalette: [] };
    m.colors = await page.evaluate(countColors);
    if (kind === 'desktop') {
      m.desk = { ...(await page.evaluate(measureDesktop)), hasNav: true };
      m.focusMissing = await focusCheck(page);
    }
    await page.evaluate(axeSource()).catch(() => {});
    m.axe = await page.evaluate(async () => (await window.axe.run(document, { resultTypes: ['violations'] })).violations.map((v) => ({ id: v.id, impact: v.impact, nodes: v.nodes.length })));
    if (!(cfg.khongChup ?? []).some((x) => p.path.startsWith(x))) {
      m.anh = `anh/${`${device}${p.path}`.replace(/[^a-z0-9]+/gi, '-').slice(0, 90)}.png`;
      await page.screenshot({ path: join(out, m.anh), fullPage: kind === 'phone' }).catch(() => {});
    }
  } catch (e) { m.error = String(e.message ?? e).split('\n')[0].slice(0, 160); }
  m.consoleErrors = [...new Set(errors)];
  Object.assign(m, kind === 'desktop' ? scoreDesktop(m) : score(m));
  if (m.aesthetic) {
    m.dep = scoreAesthetic(m.aesthetic);
    if (m.colors > 16) { m.dep.score = Math.max(0, m.dep.score - Math.min(15, m.colors - 16)); m.dep.issues.push(`${m.colors} màu khác nhau trên một trang (nên ≤ 16)`); }
  }
  await page.close();
  return m;
}

// ---- Tốc độ: điện thoại tầm trung, mạng 4G chậm -----------------------------------
const observe = () => {
  window.__kt = { lcp: 0, cls: 0, tbt: 0 };
  const on = (type, fn) => { try { new PerformanceObserver((l) => l.getEntries().forEach(fn)).observe({ type, buffered: true }); } catch { /* không hỗ trợ */ } };
  on('largest-contentful-paint', (e) => { window.__kt.lcp = e.startTime; });
  on('layout-shift', (e) => { if (!e.hadRecentInput) window.__kt.cls += e.value; });
  on('longtask', (e) => { window.__kt.tbt += Math.max(0, e.duration - 50); });
};
async function measureSpeed(browser, device, state, p) {
  const ctx = await browser.newContext({ ...device, storageState: state });
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
  await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 150, downloadThroughput: 1.6e6 / 8, uploadThroughput: 750e3 / 8 });
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  const bytes = { js: 0, css: 0, img: 0, font: 0, khac: 0 }; const type = new Map();
  cdp.on('Network.responseReceived', (e) => type.set(e.requestId, e.type));
  cdp.on('Network.loadingFinished', (e) => { const t = type.get(e.requestId); bytes[{ Script: 'js', Stylesheet: 'css', Image: 'img', Font: 'font' }[t] ?? 'khac'] += e.encodedDataLength; });
  await page.addInitScript(observe);
  await page.coverage.startJSCoverage();
  let r = null;
  try {
    await page.goto(p.url, { waitUntil: 'load', timeout: 60000 });
    await settle(page, 8000);
    r = await page.evaluate(() => ({
      ...window.__kt,
      anhThua: [...document.images].filter((i) => i.naturalWidth && i.clientWidth && !/\.svg/.test(i.currentSrc) && i.naturalWidth > i.clientWidth * devicePixelRatio * 1.6 && i.naturalWidth > 600)
        .map((i) => `${i.currentSrc.split('/').pop().slice(0, 40)} (${i.naturalWidth}px, chỉ hiện ${i.clientWidth}px)`),
    }));
    const cov = await page.coverage.stopJSCoverage();
    let total = 0, used = 0;
    for (const c of cov) {
      const len = c.source?.length ?? 0; total += len;
      const hit = new Uint8Array(len);
      for (const f of c.functions) for (const x of f.ranges) hit.fill(x.count ? 1 : 0, x.startOffset, x.endOffset);
      used += hit.reduce((a, b) => a + b, 0);
    }
    r.jsThuaKB = Math.round((total - used) / 1024); r.jsKB = Math.round(total / 1024);
    // Cuộn hết trang: khung hình nào quá 50 ms là người dùng thấy khựng.
    r.cuonGiat = await page.evaluate(() => new Promise((done) => {
      let last = performance.now(), bad = 0, n = 0; const end = last + 2500, h = document.scrollingElement.scrollHeight;
      const step = (t) => { if (t - last > 50) bad++; n++; last = t; window.scrollTo(0, h * (1 - (end - t) / 2500)); if (t < end) requestAnimationFrame(step); else done(Math.round(100 * bad / n)); };
      requestAnimationFrame(step);
    }));
    r.kb = Object.fromEntries(Object.entries(bytes).map(([k, v]) => [k, Math.round(v / 1024)]));
  } catch (e) { r = { error: String(e.message ?? e).split('\n')[0] }; }
  await ctx.close();
  return r;
}
export function scoreSpeed(m) {
  const p = penalty();
  if (m.error) { p.hit(100, `Không đo được: ${m.error}`); return p.done(); }
  const s = (ms) => `${(ms / 1000).toFixed(1)} giây`;
  // Trang chỉ có canvas (game) thì trình duyệt không báo mốc này: lcp = 0, không tính.
  p.hit(m.lcp > 4000 ? 25 : m.lcp > 2500 ? 10 : 0, `Nội dung chính hiện chậm: ${s(m.lcp)} (nên ≤ 2,5)`);
  p.hit(m.tbt > 600 ? 20 : m.tbt > 200 ? 10 : 0, `Bấm không ăn trong ${s(m.tbt)} khi đang tải (nên ≤ 0,2)`);
  p.hit(m.cls > 0.25 ? 20 : m.cls > 0.1 ? 10 : 0, `Nội dung nhảy chỗ khi tải: ${m.cls.toFixed(2)} (nên ≤ 0,1)`);
  p.hit(m.kb.js > 1000 ? 15 : m.kb.js > 300 ? 5 : 0, `Tải ${m.kb.js} KB JS (nên ≤ 300)`);
  p.hit(m.kb.img > 3000 ? 15 : m.kb.img > 1000 ? 5 : 0, `Tải ${m.kb.img} KB ảnh (nên ≤ 1000)`);
  p.hit(m.jsThuaKB > 200 && m.jsThuaKB > m.jsKB / 2 ? 5 : 0, `${m.jsThuaKB}/${m.jsKB} KB JS (đã giải nén) tải về mà trang không dùng tới`);
  p.hit(Math.min(10, 2 * m.anhThua.length), `Ảnh to hơn chỗ hiện: ${m.anhThua.slice(0, 4).join('; ')}`);
  p.hit(m.cuonGiat > 10 ? 10 : 0, `Cuộn bị khựng ở ${m.cuonGiat}% khung hình`);
  return p.done();
}

// ---- Việc thật, khai trong kiem-thu.json ------------------------------------------
/** Tìm chỗ bấm: "css=…" là bộ chọn CSS, còn lại là chữ người dùng nhìn thấy. */
const find = (page, s) => (s.startsWith('css=') ? page.locator(s.slice(4))
  : page.getByRole('button', { name: s }).or(page.getByRole('link', { name: s })).or(page.getByLabel(s)).or(page.getByPlaceholder(s)).or(page.getByText(s))).filter({ visible: true }).first();
async function step(page, r, st, base) {
  const [[k, v]] = Object.entries(st);
  if (k === 'mo') await page.goto(new URL(v, base).href);
  else if (k === 'bam') await r.tap(find(page, v));
  else if (k === 'nhap') await r.type(find(page, v[0]), v[1]);
  else if (k === 'chon') await r.pick(find(page, v[0]), v[1]);
  else if (k === 'phim') await page.keyboard.press(v);
  else if (k === 'thay') await find(page, v).waitFor({ timeout: 10000 }).catch(() => { throw new Error(`không thấy “${v}”`); });
  else if (k === 'khongThay') { await settle(page, 3000); if (await page.getByText(v).filter({ visible: true }).count()) throw new Error(`vẫn thấy “${v}”`); }
  else if (k === 'diaChi') await page.waitForURL(new RegExp(v), { timeout: 10000 }).catch(() => { throw new Error(`địa chỉ là ${page.url()}, không khớp ${v}`); });
  else throw new Error(`bước không hiểu: ${k}`);
}
async function runTasks(ctx, base, cfg, write) {
  const out = [];
  for (const t of cfg.viec ?? []) {
    const row = { title: t.ten, target: { taps: t.chamToiDa ?? 5, screens: t.manToiDa ?? 4, seconds: t.giayToiDa ?? 15 }, taps: 0, screens: 0, ms: 0 };
    if (t.ghi && !write) { out.push({ ...row, skipped: 'việc này ghi dữ liệu, chỉ chạy khi có --write', score: undefined, issues: ['bỏ qua: cần --write'] }); continue; }
    const page = await ctx.newPage(); page.setDefaultTimeout(10000);
    const errors = []; page.on('pageerror', (e) => errors.push(e.message));
    const r = taskRunner(page);
    try {
      const [first, ...rest] = t.buoc;
      if (first.mo !== undefined) await step(page, r, first, base);
      r.start(); const t0 = Date.now();
      for (const s of first.mo !== undefined ? rest : t.buoc) await step(page, r, s, base);
      row.ms = Date.now() - t0; row.ok = true;
    } catch (e) { row.ok = false; row.error = String(e.message ?? e).split('\n')[0].slice(0, 160); }
    Object.assign(row, r.st); r.stop();
    if (errors.length) row.note = `Lỗi JS khi làm: ${errors[0].slice(0, 100)}`;
    // Dọn luôn chạy, kể cả khi việc hỏng giữa chừng.
    for (const s of t.don ?? []) await step(page, r, s, base).catch((e) => { row.note = `${row.note ?? ''} DỌN DỮ LIỆU KHÔNG XONG: ${e.message.split('\n')[0]}`; });
    await page.close();
    out.push({ ...row, ...scoreTask(row) });
  }
  return out;
}

// ---- Bảo mật nhìn từ ngoài (chỉ gửi yêu cầu đọc) ------------------------------------
async function security(guest, base, cfg, ctx, loggedIn, scripts) {
  const p = penalty(), unmeasured = [], notes = [];
  const get = async (path) => guest.request.get(new URL(path, base).href, { maxRedirects: 0, failOnStatusCode: false, timeout: 15000 }).catch(() => null);
  const u = new URL(base), local = /^(localhost|127\.|\[::1\]|0\.0\.0\.0)/.test(u.hostname);
  const home = await get(base);
  const h = home?.headers() ?? {}, csp = h['content-security-policy'] ?? '';
  const miss = [];
  if (!/DENY|SAMEORIGIN/i.test(h['x-frame-options'] ?? '') && !/frame-ancestors/.test(csp)) miss.push('chống nhúng khung');
  if (h['x-content-type-options'] !== 'nosniff') miss.push('nosniff');
  if (!h['referrer-policy']) miss.push('Referrer-Policy');
  if (!csp) miss.push('Content-Security-Policy');
  if (u.protocol === 'https:' && !h['strict-transport-security']) miss.push('HSTS');
  if (local && miss.length) unmeasured.push(`Header bảo vệ (thiếu ${miss.join(', ')} khi chạy trên máy): phải đo trên web thật`);
  else p.hit(Math.min(20, 4 * miss.length), `Thiếu header bảo vệ: ${miss.join(', ')}`);
  if (!local && u.protocol !== 'https:') p.hit(30, 'Web không dùng HTTPS');

  const homeBody = await home?.text().catch(() => '') ?? '';
  const leaked = [];
  // Phải đúng dạng nội dung: nhiều web trả trang chủ cho mọi địa chỉ lạ.
  for (const [path, looks] of [['/.env', /^\s*[A-Z_][A-Z0-9_]*\s*=/m], ['/.env.local', /^\s*[A-Z_][A-Z0-9_]*\s*=/m], ['/.dev.vars', /^\s*[A-Z_][A-Z0-9_]*\s*=/m], ['/.git/config', /\[core\]/], ['/package.json', /"(dependencies|scripts)"\s*:/], ['/backup.sql', /(INSERT INTO|CREATE TABLE)/i]]) {
    const r = await get(path);
    if (r?.status() === 200) { const b = await r.text().catch(() => ''); if (b !== homeBody && !/<html/i.test(b) && looks.test(b)) leaked.push(path); }
  }
  // Máy chạy thử (vite dev) phục vụ cả thư mục nguồn; chỉ web thật mới tính.
  if (local && leaked.length) unmeasured.push(`File nhạy cảm (${leaked.join(', ')} mở được trên máy chạy thử): phải đo trên web thật`);
  else p.hit(Math.min(40, 20 * leaked.length), `Tải được file nhạy cảm: ${leaked.join(', ')}`);

  const found = new Set();
  for (const [url, text] of scripts) { const r = findSecrets(text); r.secrets.forEach((s) => found.add(`${s} trong ${url.split('/').pop().slice(0, 40)}`)); r.notes.forEach((n) => notes.push(n)); }
  p.hit(Math.min(60, 40 * found.size), `Ai mở web cũng lấy được khoá bí mật: ${[...found].join('; ')}`);

  const priv = cfg.canDangNhap ?? [];
  const open = [];
  for (const path of priv) {
    const page = await guest.newPage();
    const r = await page.goto(new URL(path, base).href, { waitUntil: 'load' }).catch(() => null);
    await settle(page, 3000);
    // Chặn đúng = trả mã lỗi, chuyển sang địa chỉ khác, hoặc hiện ô mật khẩu.
    const blocked = !r || r.status() >= 400 || new URL(page.url()).pathname !== new URL(path, base).pathname || await page.locator('input[type=password]').count();
    if (!blocked) open.push(path);
    await page.close();
  }
  if (priv.length) p.hit(Math.min(60, 20 * open.length), `Mở được khi CHƯA đăng nhập: ${open.join(', ')}`);
  else unmeasured.push('Trang nào phải đăng nhập mới xem được: chưa khai "canDangNhap" trong kiem-thu.json');

  const session = (await ctx.cookies()).filter((c) => /(sess|token|auth|sid)/i.test(c.name) && !/(csrf|xsrf)/i.test(c.name));
  if (loggedIn) {
    const weak = session.filter((c) => !c.httpOnly || (!local && !c.secure) || c.sameSite === 'None');
    p.hit(Math.min(20, 10 * weak.length), `Cookie đăng nhập thiếu bảo vệ: ${weak.map((c) => c.name).join(', ')}`);
  } else unmeasured.push('Cookie đăng nhập, phân quyền từng vai: chưa đăng nhập được hoặc dự án không có đăng nhập');
  unmeasured.push('Tấn công giả lập (dò mật khẩu, chèn mã, vượt quyền): phải viết riêng cho từng dự án');
  return { ...p.done(), notes: [...new Set(notes)], unmeasured };
}

export async function auditWeb({ base, out, cfg = {}, write = false, max = 12, suites }) {
  mkdirSync(join(out, 'anh'), { recursive: true });
  const { devices } = loadPlaywright();
  const browser = await launch();
  const unmeasured = [];
  const PHONES = [['iPhone 13', devices['iPhone 13']], ['Pixel 7', devices['Pixel 7']]].map(([n, d]) => { const { defaultBrowserType, ...rest } = d; return [n, rest]; });
  const DESKS = [['Máy tính 1366', { viewport: { width: 1366, height: 768 } }], ['Máy tính 1920', { viewport: { width: 1920, height: 1080 } }]];
  const R = { trang: [], dienThoai: [], mayTinh: [], tocDo: [], viec: [], baoMat: null, bug: null, unmeasured };
  try {
    const ctx = await browser.newContext(PHONES[1][1]);
    let loggedIn = false;
    try { loggedIn = await login(ctx, base, cfg); } catch (e) { unmeasured.push(`Các trang sau đăng nhập: ${e.message.split('\n')[0]}`); }
    if (cfg.dangNhap && !process.env.KIEMTHU_PASSWORD) unmeasured.push('Các trang sau đăng nhập: chưa có biến môi trường KIEMTHU_PASSWORD');
    const scripts = new Map();
    ctx.on('response', (r) => { if (r.request().resourceType() === 'script') r.text().then((t) => scripts.set(r.url(), t)).catch(() => {}); });
    const { pages, links } = await discover(ctx, base, cfg, max);
    R.trang = pages;
    if (!pages.length) throw new Error(`không mở được ${base}`);
    const state = await ctx.storageState();
    const audit = async (list, kind) => (await Promise.all(list.map(async ([name, dev]) => {
      const c = await browser.newContext({ ...dev, storageState: state });
      const rows = await pool(pages, 2, (p) => auditPage(c, p, name, kind, out, cfg));
      await c.close(); return rows;
    }))).flat();
    if (suites.has('dienThoai')) R.dienThoai = await audit(PHONES, 'phone');
    if (suites.has('mayTinh')) R.mayTinh = await audit(DESKS, 'desktop');
    if (suites.has('bug')) {
      const broken = [], crashed = [];
      const urls = [...links].slice(0, 150);
      await pool(urls, 6, async ([l, from]) => {
        const r = await ctx.request.get(l, { maxRedirects: 5, failOnStatusCode: false, timeout: 15000 }).catch(() => null);
        if (!r) return;
        if (r.status() >= 500) crashed.push(`${new URL(l).pathname} (${r.status()}, link ở ${from})`);
        else if (r.status() === 404 || r.status() === 410) broken.push(`${new URL(l).pathname} (link ở ${from})`);
      });
      const p = penalty(), rows = [...R.dienThoai, ...R.mayTinh];
      p.hit(Math.min(30, 5 * broken.length), `Link hỏng: ${broken.slice(0, 6).join('; ')}`);
      p.hit(Math.min(30, 10 * crashed.length), `Trang lỗi máy chủ: ${crashed.slice(0, 5).join('; ')}`);
      const js = [...new Set(rows.flatMap((r) => (r.consoleErrors ?? []).map((e) => `${r.path}: ${e}`)))];
      p.hit(Math.min(30, 5 * js.length), `Lỗi JS/tải: ${js.slice(0, 4).join(' | ')}`);
      const img = [...new Set(rows.flatMap((r) => r.meta?.lazy ?? []))];
      p.hit(Math.min(15, 5 * img.length), `Ảnh không hiện: ${img.join(', ')}`);
      const first = R.dienThoai[0]?.meta;
      if (first) {
        const m = [!first.viewport && 'khai báo cỡ màn hình điện thoại', !first.title && 'tên trang', !first.lang && 'ngôn ngữ trang'].filter(Boolean);
        p.hit(5 * m.length, `Trang đầu thiếu ${m.join(', ')}`);
        const s = [!first.description && 'mô tả cho Google', !first.ogImage && 'ảnh khi chia sẻ link'].filter(Boolean);
        p.hit(2 * s.length, `Trang đầu thiếu ${s.join(', ')}`);
      }
      R.bug = { ...p.done(), daThu: urls.length };
    }
    if (suites.has('viec')) {
      if (cfg.viec?.length) R.viec = await runTasks(await browser.newContext({ ...PHONES[0][1], storageState: state }), base, cfg, write);
      else unmeasured.push('Việc thật của người dùng: chưa khai "viec" trong kiem-thu.json');
    }
    // Tốc độ đo sau cùng, từng trang một, để các phép đo khác không làm chậm máy.
    if (suites.has('tocDo')) {
      for (const p of pages.slice(0, 3)) {
        const runs = [];
        for (let i = 0; i < 3; i++) runs.push(await measureSpeed(browser, PHONES[1][1], state, p));
        const ok = runs.filter((r) => !r.error);
        const m = ok.length ? { ...ok[0], ...Object.fromEntries(['lcp', 'cls', 'tbt', 'cuonGiat'].map((k) => [k, median(ok.map((r) => r[k]))])) } : runs[0];
        R.tocDo.push({ path: p.path, ...m, ...scoreSpeed(m) });
      }
    }
    if (suites.has('baoMat')) {
      const guest = await browser.newContext();
      R.baoMat = await security(guest, base, cfg, ctx, loggedIn, scripts);
      unmeasured.push(...R.baoMat.unmeasured);
    }
  } finally { await browser.close(); }
  R.diem = {
    dienThoai: avg(R.dienThoai.map((r) => r.score)), mayTinh: avg(R.mayTinh.map((r) => r.score)),
    thamMy: avg([...R.dienThoai, ...R.mayTinh].filter((r) => r.dep).map((r) => r.dep.score)),
    viec: avg(R.viec.filter((r) => r.score !== undefined).map((r) => r.score)), tocDo: avg(R.tocDo.map((r) => r.score)),
  };
  return R;
}
