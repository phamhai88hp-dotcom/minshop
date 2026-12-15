#!/usr/bin/env node
/**
 * Kiểm tra tiện dụng Admin (UX audit) trên điện thoại.
 *
 * Mở từng trang Admin trên iPhone 13 và Pixel 7, đo các lỗi người dùng gặp
 * nhưng khó tự nhìn ra, chấm điểm 0–100 cho từng trang, chụp ảnh, và viết báo
 * cáo tiếng Việt (report.md + report.json) vào thư mục kết quả.
 *
 *   node e2e/ux-audit/audit.mjs --base http://localhost:8787 --out /tmp/ux \
 *        [--user <tên>] [--password-env QA_ADMIN_PASSWORD] [--only /admin/products]
 *
 * Mật khẩu chỉ đọc từ biến môi trường (mặc định UX_AUDIT_PASSWORD), không bao
 * giờ nhận qua tham số dòng lệnh hay ghi vào báo cáo. Chỉ ĐỌC: không bấm nút
 * lưu/xoá nào, nên chạy được cả trên bản web thật.
 *
 * Tiêu chí (trừ điểm):
 *   tràn ngang        −15  trang rộng hơn màn hình, phải vuốt ngang
 *   ô nhập < 16px     −10  iPhone tự phóng to khi chạm vào ô
 *   vùng chạm < 40px  −2/cái (tối đa −20)  nút/link quá nhỏ cho ngón tay
 *   chữ < 12px        −1/cụm (tối đa −10)  khó đọc trên điện thoại
 *   chữ tiếng Anh     −3/cụm (tối đa −15)  Admin phải 100% tiếng Việt
 *   axe nghiêm trọng  −5/lỗi (tối đa −25)  tương phản, thiếu nhãn, nút không tên…
 *   lỗi JS / tải hỏng −10
 *   không có / nhiều h1 −5
 *   tải chậm > 2,5 s  −5
 */
import { chromium, devices } from '@playwright/test';
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const require = createRequire(import.meta.url);
const axeSource = readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : fallback;
};
const BASE = (arg('base', 'http://localhost:8787')).replace(/\/$/, '');
const OUT = arg('out', '/tmp/ux-audit');
const USER = arg('user', '');
const PASSWORD = process.env[arg('password-env', 'UX_AUDIT_PASSWORD')] ?? '';
const ONLY = arg('only', '');

// Static pages. Detail pages (one product, order, customer…) are found by
// following the first matching link on their list page.
const PAGES = [
  ['/admin', 'Tổng quan'],
  ['/admin/products', 'Sản phẩm'],
  ['/admin/products/new', 'Thêm sản phẩm'],
  ['@/admin/products a[href$="/edit"]', 'Sửa sản phẩm'],
  ['/admin/inventory', 'Kho'],
  ['/admin/categories', 'Danh mục'],
  ['/admin/categories/new', 'Thêm danh mục'],
  ['/admin/product-profiles', 'Hồ sơ SKU'],
  ['/admin/content-drafts', 'Mô tả & bài đăng'],
  ['/admin/orders', 'Đơn hàng'],
  ['@/admin/orders a[href^="/admin/orders/ord_"]', 'Chi tiết đơn'],
  ['/admin/orders/nhap-ngoai', 'Nhập đơn ngoài'],
  ['/admin/orders/yeu-cau', 'Yêu cầu đặt hàng'],
  ['/admin/orders/mau-tra-loi', 'Mẫu trả lời'],
  ['/admin/customers', 'Khách hàng'],
  ['@/admin/customers a[href^="/admin/customers/"]:not([href$="phan-tich"])', 'Chi tiết khách'],
  ['/admin/shipping', 'Vận chuyển'],
  ['/admin/pages', 'Bài viết & trang'],
  ['/admin/pages/new', 'Viết bài mới'],
  ['@/admin/pages a[href$="/edit"]', 'Sửa bài viết'],
  ['/admin/navigation', 'Menu web'],
  ['/admin/media', 'Thư viện ảnh'],
  ['/admin/media-intake', 'Nạp ảnh gốc'],
  ['/admin/settings', 'Cài đặt'],
  ['/admin/users', 'Nhân viên'],
  ['/admin/audit', 'Lịch sử'],
  ['/admin/account', 'Tài khoản'],
];

const DEVICES = [
  ['iPhone 13', devices['iPhone 13']],
  ['Pixel 7', devices['Pixel 7']],
];

// Words that only show up in English UI text. Proper names and technical
// terms people use as-is in Vietnamese (Stripe, Drive, SKU, Email…) are fine.
const ENGLISH = /\b(the|and|your|this|that|with|from|will|when|not|are|has|have|you|all|any|save|delete|edit|view|search|apply|cancel|back|next|remove|add|new|upload|update|settings?|orders?|products?|customers?|status|total|actions?|enabled?|disabled?|yes|no|none|optional|required|loading|failed|error|success|continue|confirm|close|open|show|hide|keep|leave|blank|clear|select|choose|pick|default|reset|refresh|items?|price|stock|name|title|description|find|export|import|filter|sort|any|payments?|methods?|fulfillment|when|done|ok)\b/i;
const ENGLISH_OK = /\b(Stripe|Shippo|Resend|Turnstile|Cloudflare|Google|Drive|Gemini|Groq|Supabase|Facebook|TikTok|Shopee|Zalo|Excel|CSV|PDF|SKU|URL|API|AI|Email|email|demo|R2|D1|HEIC|RAW|MOV|MP4|WebP|JPG|PNG|VNĐ|COD)\b/g;

function measure() {
  const vw = window.innerWidth;
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) return false;
    const st = getComputedStyle(el);
    return st.visibility !== 'hidden' && st.display !== 'none' && Number(st.opacity) > 0;
  };
  const label = (el) =>
    (el.getAttribute('aria-label') || el.innerText || el.value || el.name || el.id || el.tagName)
      .trim().replace(/\s+/g, ' ').slice(0, 40);

  const overflow = [];
  if (document.scrollingElement.scrollWidth > vw + 1) {
    for (const el of document.querySelectorAll('body *')) {
      const r = el.getBoundingClientRect();
      if (r.right > vw + 1 && r.width > 0 && visible(el) && !el.closest('[class*="overflow-x-auto"]')) {
        overflow.push(`${el.tagName.toLowerCase()} “${label(el)}” rộng tới ${Math.round(r.right)}px`);
        if (overflow.length >= 5) break;
      }
    }
  }

  // Tap targets. Links inside running text are exempt (WCAG 2.5.8 inline rule).
  const small = [];
  for (const el of document.querySelectorAll('a[href], button, select, input:not([type=hidden]), summary, label[for]')) {
    if (!visible(el) || el.closest('p, li > span, td > p')?.matches?.('p') && el.tagName === 'A') continue;
    if (el.tagName === 'INPUT' && ['checkbox', 'radio'].includes(el.type)) {
      const wrap = el.closest('label');
      if (wrap && wrap.getBoundingClientRect().height >= 40) continue;
    }
    if (el.tagName === 'LABEL' && el.querySelector('input,select,textarea')) continue;
    // A caption label whose own field is visible is not a tap target; a label
    // that stands in for a hidden control (a menu toggle) is.
    if (el.tagName === 'LABEL') {
      const ctl = document.getElementById(el.htmlFor);
      if (ctl && visible(ctl) && ctl.getBoundingClientRect().width > 2) continue;
    }
    const r = el.getBoundingClientRect();
    if (r.width <= 2 && r.height <= 2) continue; // visually-hidden (sr-only) control
    if (r.height < 40 || r.width < 40) small.push(`“${label(el)}” ${Math.round(r.width)}×${Math.round(r.height)}`);
  }

  const zoomInputs = [];
  for (const el of document.querySelectorAll('input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not([type=file]), select, textarea')) {
    if (!visible(el)) continue;
    const fs = parseFloat(getComputedStyle(el).fontSize);
    if (fs < 16) zoomInputs.push(`“${label(el)}” ${fs}px`);
  }

  const tinyText = new Set();
  const english = new Set();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const text = n.textContent.trim().replace(/\s+/g, ' ');
    if (!text || !n.parentElement || !visible(n.parentElement)) continue;
    if (n.parentElement.closest('script, style, code, pre, noscript')) continue;
    if (n.parentElement.closest('option')) { /* options are listed below */ continue; }
    if (parseFloat(getComputedStyle(n.parentElement).fontSize) < 12) tinyText.add(text.slice(0, 40));
    const stripped = text.replace(window.__ENGLISH_OK, '');
    if (window.__ENGLISH.test(stripped) && !/[àáảãạăâđèéẻẽẹêìíỉĩịòóỏõọôơùúủũụưỳýỷỹỵ]/i.test(stripped)) english.add(text.slice(0, 60));
  }
  for (const o of document.querySelectorAll('main select option')) {
    const v = o.textContent.trim();
    const stripped = v.replace(window.__ENGLISH_OK, '');
    if (window.__ENGLISH.test(stripped) && !/[àáảãạăâđèéẻẽẹêìíỉĩịòóỏõọôơùúủũụưỳýỷỹỵ]/i.test(stripped)) english.add(`lựa chọn: ${v.slice(0, 50)}`);
  }
  for (const el of document.querySelectorAll('input[placeholder], textarea[placeholder], [title], [aria-label], [data-label]')) {
    for (const attr of ['placeholder', 'title', 'aria-label', 'data-label']) {
      const v = el.getAttribute(attr);
      if (!v) continue;
      const stripped = v.replace(window.__ENGLISH_OK, '');
      if (window.__ENGLISH.test(stripped) && !/[àáảãạăâđèéẻẽẹêìíỉĩịòóỏõọôơùúủũụưỳýỷỹỵ]/i.test(stripped)) english.add(`${attr}: ${v.slice(0, 50)}`);
    }
  }
  return {
    overflow,
    small: small.slice(0, 30),
    smallCount: small.length,
    zoomInputs: zoomInputs.slice(0, 10),
    tinyText: [...tinyText].slice(0, 15),
    english: [...english].slice(0, 15),
    h1: document.querySelectorAll('h1').length,
  };
}

function score(m) {
  const issues = [];
  let s = 100;
  const hit = (pts, msg) => { s -= pts; issues.push(msg); };
  if (m.error) hit(100, `Không mở được trang: ${m.error}`);
  if (m.overflow?.length) hit(15, `Tràn ngang (phải vuốt ngang): ${m.overflow.join('; ')}`);
  if (m.zoomInputs?.length) hit(10, `Ô nhập chữ nhỏ hơn 16px, iPhone tự phóng to: ${m.zoomInputs.join('; ')}`);
  if (m.smallCount) hit(Math.min(20, 2 * m.smallCount), `${m.smallCount} nút/link nhỏ hơn 40px: ${m.small.slice(0, 8).join('; ')}`);
  if (m.tinyText?.length) hit(Math.min(10, m.tinyText.length), `Chữ nhỏ hơn 12px: ${m.tinyText.slice(0, 6).join(' | ')}`);
  if (m.english?.length) hit(Math.min(15, 3 * m.english.length), `Chữ tiếng Anh: ${m.english.join(' | ')}`);
  const serious = (m.axe ?? []).filter((v) => v.impact === 'serious' || v.impact === 'critical');
  if (serious.length) hit(Math.min(25, 5 * serious.length), `Lỗi tiếp cận (axe): ${serious.map((v) => `${v.id} ×${v.nodes}`).join(', ')}`);
  if (m.consoleErrors?.length) hit(10, `Lỗi JS/tải: ${m.consoleErrors.slice(0, 3).join(' | ')}`);
  if (m.h1 !== undefined && m.h1 !== 1) hit(5, `Trang có ${m.h1} tiêu đề h1 (nên có đúng 1)`);
  if (m.loadMs > 2500) hit(5, `Tải chậm: ${m.loadMs} ms`);
  return { score: Math.max(0, s), issues };
}

const browser = await chromium.launch(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {});
const results = [];
mkdirSync(join(OUT, 'anh'), { recursive: true });

for (const [devName, dev] of DEVICES) {
  const ctx = await browser.newContext({ ...dev });
  const page = await ctx.newPage();
  await page.addInitScript(({ en, ok }) => {
    window.__ENGLISH = new RegExp(en, 'i');
    window.__ENGLISH_OK = new RegExp(ok, 'g');
  }, { en: ENGLISH.source, ok: ENGLISH_OK.source });

  await page.goto(`${BASE}/admin/login`);
  if (USER) await page.fill('[name=username]', USER);
  await page.fill('[name=password]', PASSWORD);
  await Promise.all([page.waitForURL((u) => !u.pathname.endsWith('/login')), page.locator('form button[type=submit]').click()]);

  for (const [spec, title] of PAGES) {
    let path = spec;
    if (spec.startsWith('@')) {
      const [list, ...sel] = spec.slice(1).split(' ');
      await page.goto(BASE + list).catch(() => null);
      path = await page.locator(sel.join(' ')).first().getAttribute('href', { timeout: 3000 }).catch(() => null);
      if (!path) { results.push({ device: devName, title, path: spec, skipped: 'chưa có dữ liệu để mở' }); continue; }
    }
    if (ONLY && !path.startsWith(ONLY)) continue;
    const consoleErrors = [];
    const onConsole = (msg) => { if (msg.type() === 'error') consoleErrors.push(msg.text().slice(0, 120)); };
    const onResp = (r) => { if (r.status() >= 400 && r.url().startsWith(BASE)) consoleErrors.push(`${r.status()} ${new URL(r.url()).pathname}`); };
    page.on('console', onConsole); page.on('response', onResp);
    const m = { device: devName, title, path };
    try {
      const t0 = Date.now();
      const resp = await page.goto(BASE + path, { waitUntil: 'networkidle' });
      if (resp && resp.status() >= 400) throw new Error(`HTTP ${resp.status()}`);
      m.loadMs = Date.now() - t0;
      Object.assign(m, await page.evaluate(measure));
      await page.addScriptTag({ content: axeSource });
      const axe = await page.evaluate(async () =>
        (await window.axe.run(document, { resultTypes: ['violations'] })).violations.map((v) => ({ id: v.id, impact: v.impact, help: v.help, nodes: v.nodes.length })),
      );
      m.axe = axe;
      const shot = `${devName.replace(/\W+/g, '-')}${path.replace(/[^a-z0-9]+/gi, '-')}.png`;
      await page.screenshot({ path: join(OUT, 'anh', shot), fullPage: true });
      m.screenshot = `anh/${shot}`;
    } catch (e) {
      m.error = String(e.message ?? e).slice(0, 160);
    }
    page.off('console', onConsole); page.off('response', onResp);
    m.consoleErrors = consoleErrors;
    Object.assign(m, score(m));
    results.push(m);
    console.log(`${String(m.score).padStart(3)}  ${devName.padEnd(9)} ${title}`);
  }
  await ctx.close();
}
await browser.close();

const scored = results.filter((r) => r.score !== undefined);
const avg = Math.round(scored.reduce((a, r) => a + r.score, 0) / Math.max(1, scored.length));
const lines = [
  `# Kiểm tra tiện dụng Admin trên điện thoại`,
  ``,
  `Điểm trung bình: **${avg}/100** trên ${scored.length} lượt (${DEVICES.map((d) => d[0]).join(', ')}).`,
  ``,
  `| Điểm | Máy | Trang | Vấn đề |`,
  `|---:|---|---|---|`,
  ...results
    .sort((a, b) => (a.score ?? 101) - (b.score ?? 101))
    .map((r) => `| ${r.score ?? '—'} | ${r.device} | ${r.title} | ${r.skipped ?? (r.issues.length ? r.issues.join('<br>') : 'Không thấy lỗi')} |`),
];
writeFileSync(join(OUT, 'report.md'), lines.join('\n') + '\n');
writeFileSync(join(OUT, 'report.json'), JSON.stringify({ base: BASE, avg, results }, null, 2));
console.log(`\nĐiểm trung bình ${avg}/100 — báo cáo: ${join(OUT, 'report.md')}`);
