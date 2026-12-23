/**
 * Cách đo và cách trừ điểm trên một trang (điện thoại, thẩm mỹ, máy tính, việc thật).
 * Dùng chung cho audit.mjs (shop này) và ../kiem-thu-chung (mọi dự án khác), để
 * cùng một lỗi thì ở đâu cũng bị trừ điểm như nhau.
 * Các hàm measure* chạy trong trình duyệt: không được dùng biến bên ngoài hàm.
 */
// Words that only show up in English UI text. Proper names and technical
// terms people use as-is in Vietnamese (Stripe, Drive, SKU, Email…) are fine.
export const ENGLISH = /\b(the|and|your|this|that|with|from|will|when|not|are|has|have|you|all|any|save|delete|edit|view|search|apply|cancel|back|next|remove|add|new|upload|update|settings?|orders?|products?|customers?|status|total|actions?|enabled?|disabled?|yes|no|none|optional|required|loading|failed|error|success|continue|confirm|close|open|show|hide|keep|leave|blank|clear|select|choose|pick|default|reset|refresh|items?|price|stock|name|title|description|find|export|import|filter|sort|any|payments?|methods?|fulfillment|when|done|ok)\b/i;
export const ENGLISH_OK = /\b(Stripe|Shippo|Resend|Turnstile|Cloudflare|Google|Drive|Gemini|Groq|Supabase|Facebook|TikTok|Shopee|Zalo|Excel|CSV|PDF|SKU|URL|API|AI|Email|email|demo|R2|D1|HEIC|RAW|MOV|MP4|WebP|JPG|PNG|VNĐ|COD|New Zealand|New Caledonia|Papua New Guinea)\b/g;

export function measure() {
  // Không dùng innerWidth: trên điện thoại nó tự nở theo nội dung tràn, nên tràn
  // ngang không bao giờ bị phát hiện (23/12/2026).
  const vw = document.documentElement.clientWidth;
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
      if (r.right > vw + 1 && r.width > 0 && visible(el) && !el.parentElement?.closest('[class*="overflow-x-auto"]')) {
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
    if (window.__ENGLISH?.test(stripped) && !/[àáảãạăâđèéẻẽẹêìíỉĩịòóỏõọôơùúủũụưỳýỷỹỵ]/i.test(stripped)) english.add(text.slice(0, 60));
  }
  for (const o of document.querySelectorAll('main select option')) {
    const v = o.textContent.trim();
    const stripped = v.replace(window.__ENGLISH_OK, '');
    if (window.__ENGLISH?.test(stripped) && !/[àáảãạăâđèéẻẽẹêìíỉĩịòóỏõọôơùúủũụưỳýỷỹỵ]/i.test(stripped)) english.add(`lựa chọn: ${v.slice(0, 50)}`);
  }
  for (const el of document.querySelectorAll('input[placeholder], textarea[placeholder], [title], [aria-label], [data-label]')) {
    for (const attr of ['placeholder', 'title', 'aria-label', 'data-label']) {
      const v = el.getAttribute(attr);
      if (!v) continue;
      const stripped = v.replace(window.__ENGLISH_OK, '');
      if (window.__ENGLISH?.test(stripped) && !/[àáảãạăâđèéẻẽẹêìíỉĩịòóỏõọôơùúủũụưỳýỷỹỵ]/i.test(stripped)) english.add(`${attr}: ${v.slice(0, 50)}`);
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

export function score(m) {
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
export function measureAesthetic() {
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
    if (st.objectFit !== 'fill' || /\.svg(\?|$)|^data:image\/svg/.test(img.currentSrc)) continue; // SVG tự giữ tỉ lệ
    const r = { width: img.offsetWidth, height: img.offsetHeight }; // cỡ trước khi xoay/nghiêng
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

export function scoreAesthetic(a) {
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
export function measureDesktop() {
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

export async function focusCheck(page) {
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

export function scoreDesktop(m) {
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

export const VI = /[àáảãạăâđèéẻẽẹêìíỉĩịòóỏõọôơùúủũụưỳýỷỹỵ]/i;

export function taskRunner(page) {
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

export function scoreTask(t) {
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
