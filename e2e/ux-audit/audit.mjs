#!/usr/bin/env node
/**
 * BỘ ĐÁNH GIÁ TỰ CHẤM của dự án (áp dụng cho mọi thay đổi, mọi PR).
 *
 * Máy tự chấm 0–100 cho 7 bộ, không cần người chấm:
 *   1. Điện thoại   — tiện dụng trên iPhone 13 + Pixel 7 (9 tiêu chí, bên dưới)
 *   2. Thẩm mỹ      — màu lệch tông gốm, quá nhiều cỡ chữ/bo góc/chiều cao nút, ảnh méo
 *   3. Máy tính     — 1366×768 + 1920×1080: tràn, dòng chữ quá dài, viền khi bấm Tab, menu
 *   4. Chức năng    — làm việc thật (thêm SP, sửa giá, nhập kho, tìm đơn…): xong không,
 *                     mấy lần chạm, mấy màn, mấy giây, báo lỗi tiếng Việt, hỏi lại trước khi xoá
 *   5. Hiệu quả code — từ code.mjs (dòng, file, thư viện, JS/CSS, kiểm thử, mã lặp, so nhánh gốc)
 *   6. Bảo mật      — Admin/API phải đăng nhập, header, cookie, chống CSRF, file nhạy cảm,
 *                     giới hạn đăng nhập sai + phần tĩnh từ code.mjs (khoá lộ, npm audit, SQL)
 *   7. Bug          — link hỏng/404/500, lỗi JS trang khách + phần tĩnh (kiểm thử, lỗi kiểu)
 *
 *   node e2e/ux-audit/code.mjs  --out /tmp/danh-gia          (chạy ở gốc repo)
 *   node e2e/ux-audit/audit.mjs --base http://localhost:8787 --out /tmp/danh-gia \
 *        [--user <tên>] [--password-env UX_AUDIT_PASSWORD] [--write] \
 *        [--compare /tmp/danh-gia-cu/danh-gia.json] [--suites phone,desktop,...]
 *        [--pages /admin/products,=/admin] [--tasks kho,san-pham]   (từ chon.mjs: chỉ phần PR sửa)
 *
 * Mật khẩu chỉ đọc từ biến môi trường, không bao giờ qua tham số hay ghi vào báo cáo.
 * Mặc định CHỈ ĐỌC. --write bật các việc có ghi dữ liệu (bộ 4 và thử đăng nhập sai
 * nhiều lần): chỉ tạo dữ liệu mang đủ dấu QA (SKU QA-E2E-*, tên "[QA tự động]",
 * không bán) rồi dọn bằng /api/admin/qa/cleanup. Không bao giờ sửa dữ liệu thật.
 *
 * Bộ 1 — trừ điểm mỗi trang:
 *   tràn ngang −15 · ô nhập < 16px −10 · vùng chạm < 40px −2/cái (≤ −20) · chữ < 12px −1/cụm (≤ −10)
 *   chữ tiếng Anh −3/cụm (≤ −15) · axe nghiêm trọng −5/lỗi (≤ −25) · lỗi JS/tải −10 · h1 ≠ 1 −5 · tải > 2,5 s −5
 */
import { chromium, devices } from '@playwright/test';
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const axeSource = readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : fallback;
};
const BASE = (arg('base', 'http://localhost:8787')).replace(/\/$/, '');
const OUT = arg('out', '/tmp/danh-gia');
const USER = arg('user', '');
const PASSWORD = process.env[arg('password-env', 'UX_AUDIT_PASSWORD')] ?? '';
const ONLY = arg('only', '');
// --pages /admin/products,=/admin,=/  → only these pages (prefix; "=" = exact).
// --tasks kho,san-pham               → only the real tasks of these areas.
// Both come from chon.mjs (the parts a PR touches); empty = everything.
const PAGE_FILTER = arg('pages', '').split(',').filter(Boolean);
const TASK_FILTER = new Set(arg('tasks', '').split(',').filter(Boolean));
const pageWanted = (path) => {
  if (ONLY && !path.startsWith(ONLY)) return false;
  if (!PAGE_FILTER.length) return true;
  const bare = path.split('?')[0];
  return PAGE_FILTER.some((p) => p.startsWith('=') ? bare === p.slice(1) : bare === p || bare.startsWith(p + '/'));
};
const WRITE = process.argv.includes('--write');
const COMPARE = arg('compare', '');
const SUITES = new Set(arg('suites', 'phone,desktop,aesthetic,function,security,bugs').split(','));
const FIXTURE = (name) => fileURLToPath(new URL('../fixtures/' + name, import.meta.url));
// Pages that show customers' details: never screenshot them (reports can end up public).
const PRIVATE = /^\/admin(\/?$|\/(orders|customers|audit|bao-cao)(\/|$|\?))/;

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
  ['/admin/bao-cao', 'Báo cáo'],
  ['@/admin/orders a[href^="/admin/orders/ord_"]', 'Chi tiết đơn'],
  ['/admin/orders/nhap-ngoai', 'Đơn ngoài web'],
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
  // Shop pages (Hải 2026-12-18: a shop-only change must be checked on the shop).
  ['/', 'Web: trang chủ'],
  ['/products', 'Web: tất cả sản phẩm'],
  ['@/products a[href^="/products/"]', 'Web: chi tiết sản phẩm'],
  ['/search?q=binh', 'Web: tìm kiếm'],
  ['/bai-viet', 'Web: bài viết'],
  ['/cart', 'Web: giỏ hàng'],
  ['/lien-he', 'Web: liên hệ (mã QR)'],  // 2026-12-21: trang của mã QR, trước đây không được chấm
];

const DEVICES = [
  ['iPhone 13', devices['iPhone 13']],
  ['Pixel 7', devices['Pixel 7']],
];
const DESKTOPS = [
  ['Máy tính 1366', { viewport: { width: 1366, height: 768 } }],
  ['Máy tính 1920', { viewport: { width: 1920, height: 1080 } }],
];

// Words that only show up in English UI text. Proper names and technical
// terms people use as-is in Vietnamese (Stripe, Drive, SKU, Email…) are fine.
const ENGLISH = /\b(the|and|your|this|that|with|from|will|when|not|are|has|have|you|all|any|save|delete|edit|view|search|apply|cancel|back|next|remove|add|new|upload|update|settings?|orders?|products?|customers?|status|total|actions?|enabled?|disabled?|yes|no|none|optional|required|loading|failed|error|success|continue|confirm|close|open|show|hide|keep|leave|blank|clear|select|choose|pick|default|reset|refresh|items?|price|stock|name|title|description|find|export|import|filter|sort|any|payments?|methods?|fulfillment|when|done|ok)\b/i;
const ENGLISH_OK = /\b(Stripe|Shippo|Resend|Turnstile|Cloudflare|Google|Drive|Gemini|Groq|Supabase|Facebook|TikTok|Shopee|Zalo|Excel|CSV|PDF|SKU|URL|API|AI|Email|email|demo|R2|D1|HEIC|RAW|MOV|MP4|WebP|JPG|PNG|VNĐ|COD|New Zealand|New Caledonia|Papua New Guinea)\b/g;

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


// ---- Bộ 2: thẩm mỹ (đo được, không cảm tính) ------------------------------------
// Admin palette = ivory/charcoal/terracotta + warm grays + status colors. Cold
// families (blue, purple, slate…) clash with ceramics and count as off-tone.
function measureAesthetic() {
  const OFF_FAMILY = /^--color-(blue|indigo|violet|purple|pink|sky|cyan|teal|slate|zinc|neutral|stone|rose|fuchsia|lime|orange)-/;
  const probe = document.createElement('span');
  document.body.append(probe);
  const palette = new Map(); // rgb → var name
  for (const sheet of document.styleSheets) {
    let rules; try { rules = sheet.cssRules; } catch { continue; }
    const scan = (list) => {
      for (const r of list) {
        if (r.cssRules) scan(r.cssRules);
        if (!r.style) continue;
        for (const prop of r.style) {
          if (!prop.startsWith('--color-')) continue;
          probe.style.color = `var(${prop})`;
          const rgb = getComputedStyle(probe).color;
          if (!palette.has(rgb)) palette.set(rgb, prop);
        }
      }
    };
    scan(rules);
  }
  probe.remove();
  const visible = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden'; };
  const root = document.querySelector('main') ?? document.body;
  const offTone = new Set(), offPalette = new Set(), sizes = new Set(), radii = new Set(), btnHeights = new Set();
  const norm = (c) => c.replace(/rgba\((\d+), (\d+), (\d+), 1\)/, 'rgb($1, $2, $3)');
  const check = (c, where) => {
    if (!c || c === 'rgba(0, 0, 0, 0)' || c === 'transparent') return;
    const key = norm(c);
    if (/^rgba\(.*, 0(\.\d+)?\)$/.test(key) || /\/ 0?\.\d+\)$/.test(key)) return; // see-through tints of a palette color are fine
    const name = palette.get(key);
    if (name && OFF_FAMILY.test(name)) offTone.add(`${name.replace('--color-', '')} (${where})`);
    if (!name && !['rgb(255, 255, 255)', 'rgb(0, 0, 0)'].includes(key)) offPalette.add(`${key} (${where})`);
  };
  for (const el of root.querySelectorAll('*')) {
    if (!visible(el) || el.closest('option, select')) continue; // native pickers are drawn by the phone
    const st = getComputedStyle(el);
    if (el.childNodes.length && [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) {
      sizes.add(st.fontSize);
      check(st.color, `chữ ${el.tagName.toLowerCase()}`);
    }
    check(st.backgroundColor, `nền ${el.tagName.toLowerCase()}`);
    if (parseFloat(st.borderTopWidth) > 0) check(st.borderTopColor, `viền ${el.tagName.toLowerCase()}`);
    const isButton = el.matches('button, a.rounded, a[class*="rounded"][class*="px-"], input[type=submit]');
    if (isButton) {
      radii.add(st.borderTopLeftRadius);
      if (st.backgroundColor !== 'rgba(0, 0, 0, 0)' || parseFloat(st.borderTopWidth) > 0) btnHeights.add(Math.round(el.getBoundingClientRect().height / 4) * 4);
    }
  }
  // Rounded pills (9999px) count as one deliberate style, not a radius variant.
  const radiusVariants = [...radii].filter((r) => r !== '0px' && parseFloat(r) < 100);
  const distorted = [];
  for (const img of root.querySelectorAll('img')) {
    if (!visible(img) || !img.naturalWidth) continue;
    const st = getComputedStyle(img);
    if (st.objectFit !== 'fill') continue;
    const r = img.getBoundingClientRect();
    const diff = Math.abs(r.width / r.height - img.naturalWidth / img.naturalHeight) / (img.naturalWidth / img.naturalHeight);
    if (diff > 0.03) distorted.push(`${img.alt || img.src.split('/').pop()} méo ${Math.round(diff * 100)}%`);
  }
  return {
    offTone: [...offTone].slice(0, 10),
    offPalette: [...offPalette].slice(0, 10),
    fontSizes: [...sizes].sort((a, b) => parseFloat(a) - parseFloat(b)),
    radiusVariants,
    buttonHeights: [...btnHeights].sort((a, b) => a - b),
    distorted,
  };
}

function scoreAesthetic(a) {
  const issues = []; let s = 100;
  const hit = (pts, msg) => { if (pts > 0) { s -= pts; issues.push(msg); } };
  if (!a) return { score: 0, issues: ['Không đo được'] };
  hit(Math.min(20, 4 * a.offTone.length), `Màu lệch tông gốm (xanh/tím…): ${a.offTone.join(', ')}`);
  hit(Math.min(10, 2 * a.offPalette.length), `Màu ngoài bộ màu chung: ${a.offPalette.join(', ')}`);
  hit(Math.min(15, 3 * Math.max(0, a.fontSizes.length - 6)), `${a.fontSizes.length} cỡ chữ khác nhau (nên ≤ 6): ${a.fontSizes.join(' ')}`);
  hit(Math.min(12, 3 * Math.max(0, a.radiusVariants.length - 3)), `${a.radiusVariants.length} kiểu bo góc nút (nên ≤ 3): ${a.radiusVariants.join(' ')}`);
  hit(Math.min(10, 2 * Math.max(0, a.buttonHeights.length - 4)), `${a.buttonHeights.length} chiều cao nút khác nhau (nên ≤ 4): ${a.buttonHeights.join('/')}px`);
  hit(Math.min(20, 5 * a.distorted.length), `Ảnh bị méo: ${a.distorted.join('; ')}`);
  return { score: Math.max(0, s), issues };
}

// ---- Bộ 3: máy tính ---------------------------------------------------------
function measureDesktop() {
  const visible = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden'; };
  const longLines = [];
  for (const el of document.querySelectorAll('main p, main li, main dd, main label')) {
    if (!visible(el) || el.innerText.length < 120) continue;
    const st = getComputedStyle(el);
    // Average Vietnamese glyph ≈ 0.5em wide.
    const chars = Math.round(el.clientWidth / (parseFloat(st.fontSize) * 0.5));
    if (chars > 110) longLines.push(`“${el.innerText.slice(0, 30)}…” ~${chars} ký tự/dòng`);
    if (longLines.length >= 5) break;
  }
  const nav = [...document.querySelectorAll('nav, aside')].find((n) => visible(n) && n.querySelectorAll('a[href^="/admin"]').length >= 5);
  return { longLines, hasNav: Boolean(nav) };
}

async function focusCheck(page) {
  // Tab to the first three controls: each must show a visible focus ring.
  const missing = [];
  await page.locator('body').click({ position: { x: 1, y: 1 } }).catch(() => {});
  for (let i = 0; i < 3; i++) {
    await page.keyboard.press('Tab');
    const r = await page.evaluate(() => {
      const el = document.activeElement;
      if (!el || el === document.body) return null;
      const st = getComputedStyle(el);
      const ring = (st.outlineStyle !== 'none' && parseFloat(st.outlineWidth) > 0) || (st.boxShadow && st.boxShadow !== 'none');
      return { ring, label: (el.getAttribute('aria-label') || el.innerText || el.tagName).trim().slice(0, 30) };
    });
    if (r && !r.ring) missing.push(r.label);
  }
  return missing;
}

function scoreDesktop(m) {
  // Same rules as the phone, minus the finger/zoom ones that don't apply to a mouse.
  const base = score({ ...m, smallCount: 0, small: [], zoomInputs: [], tinyText: [] });
  let s = base.score;
  const issues = base.issues;
  const hit = (pts, msg) => { if (pts > 0) { s -= pts; issues.push(msg); } };
  if (m.desk) {
    hit(Math.min(10, 2 * m.desk.longLines.length), `Dòng chữ quá dài, khó đọc: ${m.desk.longLines.join('; ')}`);
    if (!m.desk.hasNav && m.path?.startsWith('/admin')) hit(10, 'Không thấy menu bên trái trên máy tính'); // the shop has a top menu
  }
  if (m.focusMissing?.length) hit(Math.min(10, 4 * m.focusMissing.length), `Bấm Tab không thấy viền đang chọn: ${m.focusMissing.join(', ')}`);
  return { score: Math.max(0, s), issues };
}

// ---- Bộ 4: chức năng & tiện dụng (việc thật) ------------------------------------
const VI = /[àáảãạăâđèéẻẽẹêìíỉĩịòóỏõọôơùúủũụưỳýỷỹỵ]/i;

function taskRunner(page) {
  const st = { taps: 0, typed: 0, screens: 0 };
  const onNav = (f) => { if (f === page.mainFrame()) st.screens++; };
  return {
    st,
    tap: async (loc) => { st.taps++; await loc.click(); },
    type: async (loc, v) => { st.typed++; await loc.fill(v); },
    pick: async (loc, v) => { st.taps++; await loc.selectOption(v); },
    files: async (loc, f) => { st.taps++; await loc.setInputFiles(f); },
    start: () => { st.taps = 0; st.typed = 0; st.screens = 1; page.on('framenavigated', onNav); },
    stop: () => page.off('framenavigated', onNav),
  };
}

function scoreTask(t) {
  if (t.skipped) return { score: undefined, issues: [t.skipped] };
  const issues = [];
  if (!t.ok) return { score: 0, issues: [`Không làm xong: ${t.error ?? 'không rõ'}`] };
  let s = 60;
  const part = (got, target, pts, label) => {
    if (got <= target) return s += pts;
    s += Math.round(pts * target / got);
    issues.push(`${label}: ${got} (mục tiêu ≤ ${target})`);
  };
  part(t.taps, t.target.taps, 15, 'Số lần chạm');
  part(t.screens, t.target.screens, 10, 'Số màn hình');
  part(Math.round(t.ms / 1000), t.target.seconds, 10, 'Thời gian (giây)');
  if (t.message !== undefined && !VI.test(t.message)) issues.push(`Thông báo không phải tiếng Việt: “${t.message}”`);
  else s += 5;
  if (t.note) issues.push(t.note);
  return { score: Math.min(100, s), issues };
}

// Which area each real task belongs to (chon.mjs picks areas from the files a PR
// changes). "Thêm sản phẩm" also serves kho: the stock task uses its product.
const TASK_AREA = {
  'Thêm sản phẩm có ảnh': ['san-pham', 'kho'],
  'Sửa giá sản phẩm': ['san-pham'],
  'Nhập kho 1 sản phẩm': ['kho'],
  'Thêm danh mục rồi xoá (phải hỏi lại)': ['danh-muc'],
  'Tìm đơn hàng theo mã': ['don-hang'],
  'Mở đơn, thấy nút đổi trạng thái': ['don-hang'],
  'Sao chép mẫu trả lời': ['don-hang'],
  'Báo lỗi khi quên nhập (tiếng Việt)': ['san-pham'],
};
async function runTasks(page) {
  const out = [];
  const r = taskRunner(page);
  const stamp = Date.now().toString(36).toUpperCase();
  const sku = `QA-E2E-DG${stamp}`;
  const name = `[QA tự động] Bình đánh giá ${stamp}`;
  const task = async (title, target, write, fn) => {
    if (TASK_FILTER.size && !TASK_AREA[title]?.some((a) => TASK_FILTER.has(a))) return; // not the part this PR touches
    const t = { title, target, taps: 0, screens: 0, ms: 0 };
    if (write && !WRITE) { t.skipped = 'Bỏ qua: việc này ghi dữ liệu, chỉ chạy khi có --write'; out.push(t); return; }
    const errors = []; const onErr = (e) => errors.push(e.message);
    page.on('pageerror', onErr);
    try {
      await fn.prepare?.();
    } catch (e) {
      t.skipped = `Bỏ qua: ${String(e.message ?? e).split('\n')[0]}`; out.push(t); console.log(`bỏ qua  ${title}`); return;
    }
    try {
      r.start();
      const t0 = Date.now();
      const res = await fn.run();
      t.ms = Date.now() - t0;
      Object.assign(t, r.st, res ?? {});
      t.ok = true;
    } catch (e) {
      t.ok = false; t.error = String(e.message ?? e).split('\n')[0].slice(0, 160);
      Object.assign(t, r.st);
    }
    r.stop(); page.off('pageerror', onErr);
    if (errors.length) { t.note = `Lỗi JS khi làm: ${errors[0].slice(0, 100)}`; }
    out.push(t);
    console.log(`${t.ok ? 'xong' : 'HỎNG'}  ${title}  (${t.taps} chạm, ${t.screens} màn, ${Math.round(t.ms / 1000)} s)`);
  };
  const tab = (href) => page.locator(`a[href="${href}"]:visible`).first();

  await task('Thêm sản phẩm có ảnh', { taps: 9, screens: 3, seconds: 30 }, true, {
    prepare: () => page.goto(BASE + '/admin/products'),
    run: async () => {
      await r.tap(page.locator('a[href="/admin/products/new"]:visible').first());
      await page.waitForURL(/\/admin\/products\/new/);
      const form = page.locator('form[action$="/api/admin/products"]');
      const drive = form.locator('#nt-originals');
      await r.files((await drive.count()) ? drive : page.locator('#image'), FIXTURE('qa-photo.jpg'));
      const cat = form.locator('#sku-category');
      if ((await cat.count()) && !(await cat.inputValue())) await r.pick(cat, { index: 1 });
      if (await form.locator('#sku').count()) await r.type(form.locator('#sku'), sku);
      await r.type(form.locator('#name'), name);
      await r.type(form.locator('#price'), '1000');
      await r.type(form.locator('#stock'), '0');
      if (!(await form.locator('#weight').inputValue())) await r.type(form.locator('#weight'), '1');
      const active = form.locator('input[name="active"][type=checkbox]');
      if ((await active.count()) && (await active.isChecked())) await r.tap(active); // test item is never for sale
      await r.tap(form.locator('button[type=submit]').last());
      await page.waitForURL((u) => !u.pathname.endsWith('/new'), { timeout: 30000 }).catch(async () => {
        const why = (await page.locator('#nt-form-msg, .text-red-700, [role=alert]').allInnerTexts()).map((x) => x.trim()).filter(Boolean).join(' / ');
        throw new Error(`bấm Thêm mà không lưu được${why ? `: ${why.slice(0, 140)}` : ''}`);
      });
      return { message: (await page.locator('[role=status], .bg-green-50, .text-green-800').first().innerText({ timeout: 2000 }).catch(() => 'Đã lưu')).trim() };
    },
  });

  await task('Sửa giá sản phẩm', { taps: 3, screens: 3, seconds: 10 }, true, {
    prepare: () => page.goto(BASE + '/admin/products'),
    run: async () => {
      const row = page.locator('tr, li, article').filter({ hasText: stamp }).first();
      await r.tap(row.locator('a[href$="/edit"]').first());
      await page.waitForURL(/\/edit/);
      const editUrl = page.url();
      await r.type(page.locator('#price'), '1200');
      await r.tap(page.locator('form:has(#price) button[type=submit]').last());
      await page.waitForLoadState('networkidle');
      const after = page.url();
      const screens = r.st.screens; // the check below is not part of the task
      const why = (await page.locator('#nt-form-msg, .text-red-700, [role=alert]').allInnerTexts()).map((x) => x.trim()).filter((x) => x && x !== 'Đăng xuất').join(' / ');
      await page.goto(editUrl);
      const v = await page.locator('#price').inputValue().catch(() => '?');
      if (!/^1\.?200/.test(v.replace(/\s/g, ''))) throw new Error(`giá sau khi lưu là ${v} (trang ${new URL(after).pathname}${why ? `, báo: ${why.slice(0, 120)}` : ''})`);
      return { screens };
    },
  });

  await task('Nhập kho 1 sản phẩm', { taps: 5, screens: 2, seconds: 15 }, true, {
    prepare: () => page.goto(BASE + '/admin/inventory'),
    run: async () => {
      const form = page.locator('form[action="/api/admin/inventory"]').first();
      await r.tap(form.locator('label:has(input[name="type"][value="in"])'));
      const value = await form.locator('select[name="item"] option', { hasText: sku }).first().getAttribute('value');
      await r.pick(form.locator('select[name="item"]'), value);
      await r.type(form.locator('input[name="qty"]'), '1');
      await r.type(form.locator('input[name="note"]'), 'Kiểm tra tự động');
      await r.tap(form.locator('button[type=submit]'));
      await page.waitForLoadState('networkidle');
      const msg = (await page.locator('[role=status], [role=alert], .bg-green-50, .bg-red-50').first().innerText({ timeout: 2000 }).catch(() => '')).trim();
      if (/lỗi|không/i.test(msg) && !/thành công|đã/i.test(msg)) throw new Error(msg);
      return { message: msg || undefined };
    },
  });

  await task('Xuất kho 1 sản phẩm (bán lẻ)', { taps: 5, screens: 2, seconds: 15 }, true, {
    prepare: () => page.goto(BASE + '/admin/inventory'),
    run: async () => {
      const form = page.locator('form[action="/api/admin/inventory"]').first();
      await r.tap(form.locator('label:has(input[name="type"][value="out"])'));
      const value = await form.locator('select[name="item"] option', { hasText: sku }).first().getAttribute('value');
      await r.pick(form.locator('select[name="item"]'), value);
      await r.tap(form.locator('label:has(input[name="channel"][value="offline"])'));
      await r.type(form.locator('input[name="qty"]'), '1');
      await r.tap(form.locator('button[type=submit]'));
      await page.waitForLoadState('networkidle');
      const msg = (await page.locator('[role=status], [role=alert]').first().innerText({ timeout: 2000 }).catch(() => '')).trim();
      if (!/Đã ghi phiếu xuất/.test(msg)) throw new Error(msg || 'không thấy thông báo đã ghi');
      return { message: msg };
    },
  });

  await task('Thêm danh mục rồi xoá (phải hỏi lại)', { taps: 5, screens: 4, seconds: 15 }, true, {
    prepare: () => page.goto(BASE + '/admin/categories'),
    run: async () => {
      const cname = `[QA tự động] Danh mục ${stamp}`;
      await r.tap(page.locator('a[href="/admin/categories/new"]:visible').first());
      await r.type(page.locator('#name'), cname);
      await r.tap(page.locator('form:has(#name) button[type=submit]').last());
      await page.waitForURL((u) => u.pathname === '/admin/categories');
      let asked = false;
      page.once('dialog', (d) => { asked = true; d.accept(); });
      await r.tap(page.locator('tr').filter({ hasText: cname }).locator('form button[type=submit]').first());
      await page.waitForLoadState('networkidle');
      if (!asked) throw new Error('xoá không hỏi lại');
      if (await page.locator('tr').filter({ hasText: cname }).count()) throw new Error('xoá xong vẫn còn');
    },
  });

  await task('Tìm đơn hàng theo mã', { taps: 3, screens: 2, seconds: 10 }, false, {
    prepare: async () => {
      await page.goto(BASE + '/admin/orders');
      const href = await page.locator('a[href^="/admin/orders/ord_"]').first().getAttribute('href', { timeout: 3000 }).catch(() => null);
      if (!href) throw new Error('chưa có đơn hàng nào để thử');
      r.code = href.split('/').pop();
      await page.goto(BASE + '/admin/products');
    },
    run: async () => {
      await r.tap(tab('/admin/orders'));
      await page.waitForURL(/\/admin\/orders/);
      await r.type(page.locator('input[name="q"]'), r.code);
      await r.tap(page.locator('form:has(input[name="q"]) button[type=submit]'));
      await page.waitForLoadState('networkidle');
      if (!(await page.locator(`a[href$="${r.code}"]`).count()) && !page.url().endsWith(r.code)) throw new Error('không ra đơn');
    },
  });

  await task('Mở đơn, thấy nút đổi trạng thái', { taps: 2, screens: 3, seconds: 10 }, false, {
    prepare: async () => {
      await page.goto(BASE + '/admin/orders');
      if (!(await page.locator('a[href^="/admin/orders/ord_"]').count())) throw new Error('chưa có đơn hàng nào để thử');
      await page.goto(BASE + '/admin/products');
    },
    run: async () => {
      await r.tap(tab('/admin/orders'));
      await page.waitForURL(/\/admin\/orders/);
      await r.tap(page.locator('a[href^="/admin/orders/ord_"]').first());
      await page.waitForURL(/\/orders\/ord_/);
      const btn = page.locator('[data-nt-action], form[action*="/api/admin/orders"] button').first();
      if (!(await btn.count())) throw new Error('không có nút đổi trạng thái');
      const box = await btn.boundingBox();
      if (box && box.y > page.viewportSize().height * 2.5) return { note: `Nút trạng thái nằm thấp (${Math.round(box.y)}px), phải cuộn nhiều` };
    },
  });

  await task('Sao chép mẫu trả lời', { taps: 3, screens: 2, seconds: 10 }, false, {
    prepare: () => page.goto(BASE + '/admin/products'),
    run: async () => {
      await page.goto(BASE + '/admin/orders/mau-tra-loi'); // reached from Đơn hàng; counted as one tap
      r.st.taps++;
      await r.tap(page.getByRole('button', { name: 'Sao chép' }).first());
      const after = await page.getByRole('button', { name: /Đã sao chép|Bôi đen/ }).first().innerText({ timeout: 3000 });
      return { message: after };
    },
  });

  await task('Báo lỗi khi quên nhập (tiếng Việt)', { taps: 2, screens: 2, seconds: 8 }, false, {
    prepare: () => page.goto(BASE + '/admin/products'),
    run: async () => {
      await r.tap(page.locator('a[href="/admin/products/new"]:visible').first());
      await page.waitForURL(/\/new/);
      await r.tap(page.locator('form[action$="/api/admin/products"] button[type=submit]').last());
      const msg = (await page.locator('#nt-form-msg').innerText({ timeout: 3000 })).trim();
      if (!msg) throw new Error('bấm Lưu khi form trống mà không báo gì');
      if (!page.url().endsWith('/new')) throw new Error('form trống vẫn lưu');
      return { message: msg };
    },
  });

  if (WRITE) {
    // The server cleans a bounded slice per call; repeat while it says there is more.
    const res = await page.evaluate(async () => {
      const total = { products: 0, driveFiles: 0, driveRemaining: 0, supabase: '', calls: 0, warnings: [] };
      const until = Date.now() + 120000;
      while (Date.now() < until && total.calls < 20) {
        total.calls++;
        const r = await fetch('/api/admin/qa/cleanup', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }).catch((e) => ({ ok: false, status: 0, json: async () => ({ error: String(e) }) }));
        const b = await r.json().catch(() => ({}));
        if (!r.ok) { total.warnings.push('HTTP ' + r.status + ' ' + (b.error || '')); continue; }
        total.products += b.products || 0; total.driveFiles += b.driveFiles || 0;
        total.driveRemaining = b.driveRemaining || 0; total.supabase = b.supabase;
        for (const w of b.warnings || []) if (!total.warnings.includes(w)) total.warnings.push(w);
        if (!b.more) break;
      }
      return total;
    }).catch((e) => ({ error: String(e) }));
    cleanupResult = res;
    console.log('Dọn dữ liệu kiểm tra:', JSON.stringify(res));
  }
  return out;
}

// ---- Bộ 6: bảo mật qua HTTP --------------------------------------------------
async function securityHttp(cookie) {
  const issues = []; let s = 100;
  const hit = (pts, msg) => { s -= pts; issues.push(msg); };
  const get = (path, opts = {}) => fetch(BASE + path, { redirect: 'manual', ...opts }).catch((e) => ({ status: 0, headers: new Headers(), text: async () => String(e) }));
  const https = BASE.startsWith('https');

  // 1. Every Admin page and Admin API must refuse a visitor who is not logged in.
  const open = [];
  for (const [p] of PAGES.filter(([p]) => p.startsWith('/admin'))) { // shop pages are public on purpose
    const r = await get(p);
    if (r.status === 200) open.push(p);
  }
  const apis = ['/api/admin/products', '/api/admin/qa/items', '/api/admin/qa/health', '/api/admin/orders/requests', '/api/admin/orders/templates', '/api/admin/media', '/api/admin/inventory', '/api/admin/nt-media/status', '/api/admin/nt-content/list', '/admin/orders/export.csv', '/admin/orders/chat'];
  for (const p of apis) {
    const r = await get(p);
    if (r.status === 200) open.push(p);
  }
  const ai = await get('/api/nt-ai/next', { method: 'POST' });
  if (ai.status === 200) open.push('/api/nt-ai (không cần khoá)');
  if (open.length) hit(Math.min(60, 15 * open.length), `Mở được khi CHƯA đăng nhập: ${open.join(', ')}`);

  // 2. Security headers.
  for (const p of ['/', '/admin/login']) {
    const h = (await get(p)).headers;
    const csp = h.get('content-security-policy') ?? '';
    const miss = [];
    if (!/DENY|SAMEORIGIN/i.test(h.get('x-frame-options') ?? '') && !/frame-ancestors/.test(csp)) miss.push('chống nhúng khung (X-Frame-Options)');
    if (h.get('x-content-type-options') !== 'nosniff') miss.push('nosniff');
    if (!h.get('referrer-policy')) miss.push('Referrer-Policy');
    if (!csp) miss.push('Content-Security-Policy');
    if (https && !h.get('strict-transport-security')) miss.push('HSTS');
    if (miss.length) hit(Math.min(15, 4 * miss.length), `${p} thiếu header: ${miss.join(', ')}`);
  }

  // 3. Files that must never be served.
  const leaked = [];
  for (const p of ['/.env', '/.dev.vars', '/.git/config', '/wrangler.jsonc', '/package.json', '/seed.sql']) {
    const r = await get(p);
    if (r.status === 200) leaked.push(p);
  }
  if (leaked.length) hit(Math.min(40, 20 * leaked.length), `Tải được file nhạy cảm: ${leaked.join(', ')}`);

  // 4. Error pages must not leak code paths or stack traces.
  for (const p of ['/products/khong-ton-tai-' + Date.now(), '/api/products/%E0%A4%A']) {
    const r = await get(p);
    const body = await r.text();
    if (r.status >= 500) hit(5, `${p} trả lỗi ${r.status} thay vì 404/400`);
    if (/(\bat \S+\.(ts|js|mjs):\d+|node_modules\/|Error: .*\n\s+at )/.test(body)) hit(10, `${p} lộ chi tiết lỗi trong mã`);
  }

  // 4b. Public web chat: other sites cannot post into it, and the Telegram
  // webhook ignores calls without the bot's secret.
  const chatX = await get('/api/chat', {
    method: 'POST',
    headers: { origin: 'https://trang-gia-mao.example', 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'start', name: 'QA' }),
  });
  if (chatX.status === 200) hit(15, 'Trang lạ gửi được vào khung chat của web (thiếu kiểm tra nguồn)');
  const hook = await get('/api/chat/telegram', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  if (hook.status === 200) hit(15, 'Webhook Telegram nhận cuộc gọi không có mã bí mật');

  // 5. Session cookie flags + 6. CSRF (needs a login).
  if (cookie) {
    const flags = cookie.raw;
    if (!/HttpOnly/i.test(flags)) hit(10, 'Cookie đăng nhập thiếu HttpOnly');
    if (!/SameSite=(Lax|Strict)/i.test(flags)) hit(10, 'Cookie đăng nhập thiếu SameSite');
    if (https && !/Secure/i.test(flags)) hit(10, 'Cookie đăng nhập thiếu Secure');
    const csrf = await get('/api/admin/categories', {
      method: 'POST',
      headers: { cookie: cookie.pair, origin: 'https://trang-gia-mao.example', 'content-type': 'application/x-www-form-urlencoded' },
      body: 'name=',
    });
    if (csrf.status !== 403) hit(20, `Gửi form từ trang lạ vẫn được nhận (HTTP ${csrf.status}), thiếu chống CSRF`);
    // A copied cookie must stop working after "Đăng xuất" (server-side revoke).
    const extra = await get('/admin/login', {
      method: 'POST',
      headers: { origin: BASE, 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ username: USER, password: PASSWORD }).toString(),
    });
    const pair = (extra.headers.getSetCookie?.() ?? []).find((c) => c.startsWith('admin_session='))?.split(';')[0];
    if (pair) {
      await get('/admin/logout', { headers: { cookie: pair } });
      const reuse = await get('/admin/products', { headers: { cookie: pair } });
      if (reuse.status === 200) hit(15, 'Cookie đăng nhập vẫn dùng được sau khi bấm Đăng xuất (lấy trộm cookie là vào được)');
    } else {
      issues.push('Chưa kiểm đăng xuất (không mở được phiên thứ hai)');
    }
  } else {
    issues.push('Chưa kiểm cookie và CSRF (không đăng nhập được)');
  }

  // 7. Wrong-password throttling (only with --write: it spends the login budget).
  if (WRITE) {
    let limited = false;
    for (let i = 0; i < 25 && !limited; i++) {
      const r = await get('/admin/login', {
        method: 'POST',
        headers: { origin: BASE, 'content-type': 'application/x-www-form-urlencoded' },
        body: `username=khong-ton-tai-qa&password=sai-${i}`,
      });
      // Blocked = the edge per-IP limit (429) or the per-account lock message.
      if (r.status === 429 || (await r.text()).includes('tạm khoá')) limited = true;
    }
    if (!limited) hit(10, 'Đăng nhập sai 25 lần liên tiếp trong vài giây không bị chặn (thiếu giới hạn)');
  }
  return { score: Math.max(0, s), issues };
}

// ---- Bộ 7: bug (link hỏng, lỗi trang khách) -----------------------------------
async function crawlBugs(ctx, adminLinks) {
  const page = await ctx.newPage();
  const jsErrors = [];
  page.on('pageerror', (e) => jsErrors.push(`${new URL(page.url()).pathname}: ${e.message.slice(0, 100)}`));
  const shopLinks = new Set(['/', '/products', '/search?q=binh', '/cart']);
  const seen = new Set();
  const queue = [...shopLinks];
  while (queue.length && seen.size < 25) {
    const p = queue.shift();
    if (seen.has(p)) continue;
    seen.add(p);
    await page.goto(BASE + p, { waitUntil: 'networkidle' }).catch(() => {});
    const links = await page.$$eval('a[href^="/"]', (as) => as.map((a) => a.getAttribute('href'))).catch(() => []);
    for (const l of links) {
      const clean = l.split('#')[0];
      if (!clean || shopLinks.has(clean)) continue;
      shopLinks.add(clean);
      if (/^\/(products|categories|pages)\//.test(clean) || clean === '/') queue.push(clean);
    }
  }
  const productIssues = await checkProductPages(page, [...shopLinks].filter((l) => /^\/products\/[^/?]+$/.test(l)).slice(0, 40));
  await page.close();
  const all = [...new Set([...shopLinks, ...adminLinks])].filter((l) => !/^\/(admin\/logout|api\/|cdn-cgi\/)|export\.csv|^\/admin\/orders\/ord_|^\/admin\/customers\//.test(l)).slice(0, 200);
  const broken = [], crashed = [];
  for (const l of all) {
    const r = await ctx.request.get(BASE + l, { maxRedirects: 3 }).catch(() => null);
    if (!r) continue;
    if (r.status() >= 500) crashed.push(`${l} (${r.status()})`);
    else if (r.status() === 404) broken.push(l);
  }
  return { checked: all.length, broken, crashed, jsErrors: [...new Set(jsErrors)], productIssues };
}

// Product page consistency (Hải 2026-12-16: "Hết hàng" showed only on the first
// photo, the code did not follow the colour photo, colour rows had no code).
// The crawl only looked for 404s, so these slipped through. Checks, per page:
//  - the sold-out badge is visible on EVERY gallery photo, not just the first;
//  - with 2+ colour/variant rows, every row shows its own code (XX-NNN-NN);
//  - showing a colour's photo shows that colour's code next to "Mã:".
async function checkProductPages(page, paths) {
  const issues = [];
  for (const p of paths) {
    if (!(await page.goto(BASE + p, { waitUntil: 'networkidle' }).catch(() => null))) continue;
    const found = await page.evaluate(async () => {
      const out = [];
      const wait = () => new Promise((r) => setTimeout(r, 250));
      const track = document.querySelector('[data-hero-track]');
      const frames = track ? [...track.children].filter((el) => el.id?.startsWith('pi-')) : [];
      const badge = [...document.querySelectorAll('[data-product-gallery] span')].find((el) => /hết hàng/i.test(el.textContent || ''));
      if (track && badge && frames.length > 1) {
        for (const [i, f] of frames.entries()) {
          track.scrollLeft = f.offsetLeft; track.dispatchEvent(new Event('scroll')); await wait();
          const b = badge.getBoundingClientRect(), t = track.getBoundingClientRect();
          const inside = b.width > 0 && b.left >= t.left - 1 && b.right <= t.right + 1;
          if (!inside) { out.push(`nhãn "Hết hàng" mất khi xem ảnh ${i + 1}`); break; }
        }
      }
      const rows = [...document.querySelectorAll('input[name="variant_id"]')].map((input) => ({
        input, text: (input.closest('label')?.textContent || '').replace(/\s+/g, ' '),
      }));
      if (rows.length > 1) {
        const missing = rows.filter((r) => !/[A-Z]{2}-\d{3}-\d{2}/.test(r.text));
        if (missing.length) out.push(`${missing.length}/${rows.length} dòng màu/loại chưa có mã riêng`);
        const code = document.querySelector('[data-product-code]') || [...document.querySelectorAll('p')].find((el) => /^Mã:/.test(el.textContent?.trim() || ''));
        for (const r of rows) {
          const anchor = r.input.getAttribute('data-image-id');
          const sku = r.text.match(/[A-Z]{2}-\d{3}-\d{2}/)?.[0];
          const frame = anchor && document.getElementById('pi-' + anchor);
          if (!sku || !frame || !track || !code) continue;
          track.scrollLeft = frame.offsetLeft; track.dispatchEvent(new Event('scroll')); await wait();
          if (!(code.textContent || '').includes(sku)) { out.push(`ảnh của ${sku} nhưng mã hiện "${(code.textContent || '').trim().slice(0, 20)}"`); break; }
        }
      }
      return out;
    }).catch(() => []);
    for (const f of found) issues.push(`${p}: ${f}`);
  }
  return issues;
}

// ---- Chạy ---------------------------------------------------------------------
// A PR that only changes code (no page to look at) runs with --suites none: no browser.
const NEEDS_BROWSER = ['phone', 'aesthetic', 'desktop', 'function', 'bugs', 'security'].some((x) => SUITES.has(x));
const browser = NEEDS_BROWSER ? await chromium.launch(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {}) : null;
mkdirSync(join(OUT, 'anh'), { recursive: true });

async function login(ctx) {
  const page = await ctx.newPage();
  await page.addInitScript(({ en, ok }) => {
    window.__ENGLISH = new RegExp(en, 'i');
    window.__ENGLISH_OK = new RegExp(ok, 'g');
  }, { en: ENGLISH.source, ok: ENGLISH_OK.source });
  await page.goto(`${BASE}/admin/login`);
  if (USER) await page.fill('[name=username]', USER);
  await page.fill('[name=password]', PASSWORD);
  await Promise.all([page.waitForURL((u) => !u.pathname.endsWith('/login')), page.locator('form button[type=submit]').click()]);
  return page;
}

async function auditPages(page, devName, kind, results, adminLinks) {
  for (const [spec, title] of PAGES) {
    let path = spec;
    if (spec.startsWith('@')) {
      const [list, ...sel] = spec.slice(1).split(' ');
      if (!pageWanted(list + '/x')) continue; // detail page of a list this run does not check
      await page.goto(BASE + list).catch(() => null);
      path = await page.locator(sel.join(' ')).first().getAttribute('href', { timeout: 3000 }).catch(() => null);
      if (!path) { results.push({ device: devName, title, path: spec, skipped: 'chưa có dữ liệu để mở' }); continue; }
    }
    if (!pageWanted(path)) continue;
    const consoleErrors = [];
    const onConsole = (msg) => { if (msg.type() === 'error') consoleErrors.push(msg.text().slice(0, 120)); };
    const onResp = (r) => { if (r.status() >= 400 && r.url().startsWith(BASE)) consoleErrors.push(`${r.status()} ${new URL(r.url()).pathname}`); };
    page.on('console', onConsole); page.on('response', onResp);
    const m = { device: devName, title, path };
    try {
      const t0 = Date.now();
      const resp = await page.goto(BASE + path, { waitUntil: 'networkidle' });
      if (resp && resp.status() === 403) {
        // Owner-only page and the test account is staff: not a fault of the page.
        page.off('console', onConsole); page.off('response', onResp);
        results.push({ device: devName, title, path, skipped: 'tài khoản kiểm tra không có quyền xem trang này' });
        continue;
      }
      if (resp && resp.status() >= 400) throw new Error(`HTTP ${resp.status()}`);
      m.loadMs = Date.now() - t0;
      // The shop fades sections in (.reveal, 0.55 s). Measured mid-fade, text is
      // half transparent and axe reports low contrast that no visitor sees
      // (2026-12-18: "color-contrast ×32" on the shop, 0 once the fade ends).
      await page.evaluate(() => document.getAnimations().forEach((a) => { try { a.finish(); } catch {} })).catch(() => {});
      Object.assign(m, await page.evaluate(measure));
      if (SUITES.has('aesthetic')) m.aesthetic = await page.evaluate(measureAesthetic).catch(() => null);
      if (kind === 'desktop') {
        m.desk = await page.evaluate(measureDesktop);
        m.focusMissing = await focusCheck(page);
      }
      for (const l of await page.$$eval('a[href^="/admin"]', (as) => as.map((a) => a.getAttribute('href').split('#')[0]))) adminLinks.add(l);
      await page.addScriptTag({ content: axeSource });
      m.axe = await page.evaluate(async () =>
        (await window.axe.run(document, { resultTypes: ['violations'] })).violations.map((v) => ({ id: v.id, impact: v.impact, help: v.help, nodes: v.nodes.length })),
      );
      if (!PRIVATE.test(path)) {
        const shot = `${devName.replace(/\W+/g, '-')}${path.replace(/[^a-z0-9]+/gi, '-')}.png`;
        await page.screenshot({ path: join(OUT, 'anh', shot), fullPage: kind !== 'desktop' });
        m.screenshot = `anh/${shot}`;
      }
    } catch (e) {
      m.error = String(e.message ?? e).slice(0, 160);
    }
    page.off('console', onConsole); page.off('response', onResp);
    m.consoleErrors = consoleErrors;
    Object.assign(m, kind === 'desktop' ? scoreDesktop(m) : score(m));
    if (m.aesthetic) m.aestheticScore = scoreAesthetic(m.aesthetic);
    results.push(m);
    console.log(`${String(m.score).padStart(3)}  ${devName.padEnd(13)} ${title}`);
  }
}

const phone = [], desktop = [], adminLinks = new Set();
let cleanupResult = null;
let tasks = [], cookie = null, bugs = null, sec = null;

if (SUITES.has('phone') || SUITES.has('aesthetic') || SUITES.has('function') || SUITES.has('bugs')) {
  for (const [devName, dev] of DEVICES) {
    const ctx = await browser.newContext({ ...dev });
    const page = await login(ctx);
    if (!cookie) {
      const c = (await ctx.cookies()).find((x) => x.name === 'admin_session');
      if (c) cookie = { pair: `${c.name}=${c.value}`, raw: `${c.httpOnly ? 'HttpOnly; ' : ''}SameSite=${c.sameSite}; ${c.secure ? 'Secure' : ''}` };
    }
    // The link crawl (Pixel 7) must only use links seen AFTER the iPhone tasks
    // cleaned up their QA products, or it reports those deleted products as 404.
    if (devName === 'Pixel 7') adminLinks.clear();
    if (SUITES.has('phone') || SUITES.has('aesthetic')) await auditPages(page, devName, 'phone', phone, adminLinks);
    if (SUITES.has('function') && devName === 'iPhone 13') {
      await ctx.grantPermissions(['clipboard-read', 'clipboard-write']).catch(() => {});
      tasks = await runTasks(page);
    }
    if (SUITES.has('bugs') && devName === 'Pixel 7') bugs = await crawlBugs(ctx, adminLinks);
    await ctx.close();
  }
}
if (SUITES.has('desktop') || SUITES.has('aesthetic')) {
  for (const [devName, dev] of DESKTOPS) {
    const ctx = await browser.newContext({ ...dev });
    const page = await login(ctx);
    await auditPages(page, devName, 'desktop', desktop, adminLinks);
    await ctx.close();
  }
}
await browser?.close();
if (SUITES.has('security')) sec = await securityHttp(cookie);

// ---- Gộp điểm 7 bộ ------------------------------------------------------------
const avgOf = (xs) => (xs.length ? Math.floor(xs.reduce((a, b) => a + b, 0) / xs.length) : null);
const topIssues = (rows, pick = (r) => r.issues) => {
  const count = new Map();
  for (const r of rows) for (const i of pick(r) ?? []) {
    const key = i.split(':')[0];
    count.set(key, (count.get(key) ?? 0) + 1);
  }
  return [...count.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([k, n]) => `${k} (${n} trang)`);
};
const codePath = join(OUT, 'code.json');
const code = existsSync(codePath) ? JSON.parse(readFileSync(codePath, 'utf8')) : null;
const merge = (a, b) => (a == null ? b?.score ?? null : b == null ? a.score : Math.max(0, 100 - (100 - a.score) - (100 - b.score)));

const scoredPhone = phone.filter((r) => r.score !== undefined);
const scoredDesk = desktop.filter((r) => r.score !== undefined);
const aesRows = [...phone, ...desktop].filter((r) => r.aestheticScore);
const taskRows = tasks.map((t) => ({ ...t, ...scoreTask(t) }));
const scoredTasks = taskRows.filter((t) => t.score !== undefined);

const bugHttp = bugs ? (() => {
  const issues = []; let s = 100;
  const hit = (pts, msg) => { if (pts > 0) { s -= pts; issues.push(msg); } };
  hit(Math.min(30, 5 * bugs.broken.length), `Link hỏng (404): ${bugs.broken.slice(0, 8).join(', ')}`);
  hit(Math.min(30, 10 * bugs.crashed.length), `Trang lỗi máy chủ (500): ${bugs.crashed.slice(0, 5).join(', ')}`);
  hit(Math.min(20, 5 * bugs.jsErrors.length), `Lỗi JS trên trang khách: ${bugs.jsErrors.slice(0, 3).join(' | ')}`);
  hit(Math.min(30, 5 * (bugs.productIssues?.length ?? 0)), `Trang sản phẩm không khớp: ${(bugs.productIssues ?? []).slice(0, 4).join(' | ')}`);
  const adminJs = scoredPhone.filter((r) => r.consoleErrors?.length);
  hit(Math.min(20, 5 * adminJs.length), `Lỗi JS/tải trong Admin: ${adminJs.slice(0, 3).map((r) => `${r.title} (${r.consoleErrors[0]})`).join(' | ')}`);
  return { score: Math.max(0, s), issues };
})() : null;

const suites = [
  { key: 'phone', name: '1. Tiện dụng trên điện thoại', score: avgOf(scoredPhone.map((r) => r.score)), issues: topIssues(scoredPhone), detail: `${scoredPhone.length} lượt (${DEVICES.map((d) => d[0]).join(', ')})` },
  { key: 'aesthetic', name: '2. Thẩm mỹ', score: avgOf(aesRows.map((r) => r.aestheticScore.score)), issues: topIssues(aesRows, (r) => r.aestheticScore.issues), detail: `${aesRows.length} lượt (điện thoại + máy tính)` },
  { key: 'desktop', name: '3. Giao diện máy tính', score: avgOf(scoredDesk.map((r) => r.score)), issues: topIssues(scoredDesk), detail: `${scoredDesk.length} lượt (1366×768, 1920×1080)` },
  { key: 'function', name: '4. Chức năng & tiện dụng', score: avgOf(scoredTasks.map((t) => t.score)), issues: taskRows.filter((t) => t.issues.length).map((t) => `${t.title}: ${t.issues.join('; ')}`), detail: `${scoredTasks.filter((t) => t.ok).length}/${scoredTasks.length} việc làm xong` },
  { key: 'code', name: '5. Hiệu quả sửa code', score: code?.suites.code.score ?? null, issues: code?.suites.code.issues ?? ['Chưa chạy code.mjs'], detail: code ? `${code.now.lines} dòng / ${code.now.files} file${code.base ? ` (nhánh gốc ${code.base.lines} / ${code.base.files})` : ''}` : '' },
  { key: 'security', name: '6. Bảo mật', score: merge(sec, code?.suites.securityStatic), issues: [...(sec?.issues ?? []), ...(code?.suites.securityStatic.issues ?? [])], detail: 'HTTP + mã nguồn' },
  { key: 'bugs', name: '7. Bug', score: merge(bugHttp, code?.suites.bugStatic), issues: [...(bugHttp?.issues ?? []), ...(code?.suites.bugStatic.issues ?? [])], detail: bugs ? `${bugs.checked} link đã thử` : '' },
].filter((x) => SUITES.has(x.key) || (code && (x.key === 'code' || x.key === 'bugs')));
// On a PR that does not run suite 7, its static half (tests + type errors from code.mjs) still shows.
for (const x of suites) if (x.key === 'bugs' && !SUITES.has('bugs')) x.detail = 'chỉ kiểm thử + lỗi kiểu (dò link chạy mỗi sáng)';

const prev = COMPARE && existsSync(COMPARE) ? JSON.parse(readFileSync(COMPARE, 'utf8')) : null;
const prevScore = (k) => prev?.suites?.find((x) => x.key === k)?.score;
const overall = avgOf(suites.map((x) => x.score).filter((x) => x != null));

const L = [
  `# Bộ đánh giá tự chấm — ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC`,
  ``,
  `Trang kiểm: ${BASE}${WRITE ? ' (có chạy việc ghi dữ liệu QA, đã dọn)' : ' (chỉ đọc)'}. Điểm chung: **${overall}/100**.`,
  ``,
  `| Bộ | Điểm | Lần trước | Ghi chú | Vấn đề chính |`,
  `|---|---:|---:|---|---|`,
  ...suites.map((x) => `| ${x.name} | **${x.score ?? '—'}** | ${prevScore(x.key) ?? '—'} | ${x.detail} | ${x.issues.length ? x.issues.slice(0, 4).join('<br>') : 'Không thấy lỗi'} |`),
  ``,
  `## 4. Việc thật`,
  `| Việc | Điểm | Xong | Chạm | Màn | Giây | Ghi chú |`,
  `|---|---:|---|---:|---:|---:|---|`,
  ...taskRows.map((t) => `| ${t.title} | ${t.score ?? '—'} | ${t.skipped ? 'bỏ qua' : t.ok ? 'có' : 'KHÔNG'} | ${t.taps}/${t.target.taps} | ${t.screens}/${t.target.screens} | ${Math.round(t.ms / 1000)}/${t.target.seconds} | ${t.issues.join('; ')} |`),
  ``,
  `## 1 + 2. Từng trang trên điện thoại`,
  `| Điểm | Thẩm mỹ | Máy | Trang | Vấn đề |`,
  `|---:|---:|---|---|---|`,
  ...phone.slice().sort((a, b) => (a.score ?? 101) - (b.score ?? 101)).map((r) => `| ${r.score ?? '—'} | ${r.aestheticScore?.score ?? '—'} | ${r.device} | ${r.title} | ${r.skipped ?? ([...(r.issues ?? []), ...(r.aestheticScore?.issues ?? [])].join('<br>') || 'Không thấy lỗi')} |`),
  ``,
  `## 3. Từng trang trên máy tính`,
  `| Điểm | Thẩm mỹ | Màn | Trang | Vấn đề |`,
  `|---:|---:|---|---|---|`,
  ...desktop.slice().sort((a, b) => (a.score ?? 101) - (b.score ?? 101)).map((r) => `| ${r.score ?? '—'} | ${r.aestheticScore?.score ?? '—'} | ${r.device} | ${r.title} | ${r.skipped ?? ([...(r.issues ?? []), ...(r.aestheticScore?.issues ?? [])].join('<br>') || 'Không thấy lỗi')} |`),
  ``,
  code ? `## 5. Số liệu mã nguồn (nay / nhánh gốc ${code.baseRef})\n| Chỉ số | Nay | Gốc |\n|---|---:|---:|\n` +
    [['Dòng mã', 'lines'], ['File', 'files'], ['File kiểm thử', 'testFiles'], ['Thư viện chạy web', 'dependencies'], ['Thư viện phát triển', 'devDependencies'], ['Đường API', 'apiEndpoints'], ['Chỗ lặp class dài', 'repeatedClassUses']]
      .map(([l, k]) => `| ${l} | ${code.now[k]} | ${code.base?.[k] ?? '—'} |`).join('\n') +
    `\n| JS / CSS gửi xuống (KB) | ${code.now.bundle ? `${code.now.bundle.jsKB} / ${code.now.bundle.cssKB}` : 'chưa build'} | — |` +
    `\n| Kiểm thử | ${code.tests ? `${code.tests.passed}/${code.tests.total} đạt` : 'không chạy lại'} | — |\n| Lỗi kiểu | ${code.typeErrors ?? '—'} | — |` +
    `\n| npm audit (nghiêm trọng/cao/TB) | ${code.npmAudit ? `${code.npmAudit.critical}/${code.npmAudit.high}/${code.npmAudit.moderate}` : '—'} | — |` : '',
];
writeFileSync(join(OUT, 'report.md'), L.join('\n') + '\n');
// Short version safe for a public page (GitHub run summary): scores and kinds of problem only.
const S = [
  `## Bộ đánh giá tự chấm: **${overall}/100**`,
  ``,
  `| Bộ | Điểm | Lần trước | Ghi chú | Vấn đề chính |`,
  `|---|---:|---:|---|---|`,
  ...suites.map((x) => `| ${x.name} | **${x.score ?? '—'}** | ${prevScore(x.key) ?? '—'} | ${x.detail} | ${x.issues.length ? x.issues.slice(0, 4).map((i) => (x.key === 'phone' || x.key === 'desktop' || x.key === 'aesthetic') ? i : i.slice(0, 160)).join('<br>') : 'Không thấy lỗi'} |`),
  ``,
  `### Trang còn lỗi (trừ trang có thông tin khách)`,
  ...[...phone, ...desktop].filter((r) => r.score !== undefined && r.score < 100 && !PRIVATE.test(r.path))
    .sort((a, b) => a.score - b.score).slice(0, 20)
    .map((r) => `- **${r.score}** ${r.device} · ${r.title}: ${r.issues.map((i) => i.slice(0, 200)).join(' · ')}`),
  ``,
  `| Việc thật | Điểm | Chạm | Màn | Giây |`,
  `|---|---:|---:|---:|---:|`,
  ...taskRows.map((t) => `| ${t.title} | ${t.score ?? (t.skipped ? 'bỏ qua' : '—')} | ${t.taps}/${t.target.taps} | ${t.screens}/${t.target.screens} | ${Math.round(t.ms / 1000)}/${t.target.seconds} |`),
];
writeFileSync(join(OUT, 'summary.md'), S.join('\n') + '\n');
writeFileSync(join(OUT, 'danh-gia.json'), JSON.stringify({ base: BASE, at: new Date().toISOString(), overall, suites, tasks: taskRows, cleanup: cleanupResult, phone, desktop, security: sec, bugs, code }, null, 2));
console.log('\n' + suites.map((x) => `${String(x.score ?? '—').padStart(3)}  ${x.name}`).join('\n'));
console.log(`\nĐiểm chung ${overall}/100 — báo cáo: ${join(OUT, 'report.md')}`);
