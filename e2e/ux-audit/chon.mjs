#!/usr/bin/env node
/**
 * CHỌN PHẦN KIỂM THỬ THEO PHẦN BỊ SỬA (Hải 18/12/2026: "sửa gì thì chạy phần tương ứng").
 *
 * Đọc các file PR sửa so với nhánh gốc và quyết định chạy bộ nào, trên trang nào:
 *   - chỉ đổi chữ (tên cột, nhãn, thông báo)      → 1 điện thoại + 3 máy tính, chỉ các trang dùng file đó
 *   - đổi giao diện (thêm cột, class, CSS, thẻ mới) → thêm 2 thẩm mỹ
 *   - đổi xử lý (code, API, file mới = tính năng)  → thêm 4 chức năng (chỉ việc thật của khu đó) + 5 hiệu quả code
 *   - đụng đăng nhập, quyền, giá vốn, đơn hàng, tải file, API, CSDL → thêm 6b tấn công giả lập
 *   - đụng thứ dùng chung cả web (thư viện, cấu hình, middleware, chính bộ kiểm thử) → chạy đủ
 *   - chỉ tài liệu (.md, docs/) → không chạy gì
 * Bộ 7 (bug, dò link toàn web) và bộ đầy đủ chạy mỗi sáng trên web thật (daily-web-check.yml).
 *
 * Trang bị ảnh hưởng được tìm bằng đồ thị import: file sửa → mọi trang src/pages dùng nó
 * (trực tiếp hay qua component/layout). Mô tả PR có thể THÊM phần, không bớt được:
 *   "Kiểm thử thêm: thẩm mỹ, chức năng"   hoặc   "Kiểm thử: đầy đủ"
 *
 *   node e2e/ux-audit/chon.mjs [--base-ref origin/demo-vnd-ceramics] [--github-output FILE] [--summary FILE]
 *   (mô tả PR đọc từ biến môi trường PR_BODY)
 */
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, normalize, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

export const SUITE_NAMES = {
  phone: '1. Điện thoại', aesthetic: '2. Thẩm mỹ', desktop: '3. Máy tính', function: '4. Chức năng',
  code: '5. Hiệu quả code', security: '6. Bảo mật (HTTP)', attack: '6b. Tấn công giả lập', bugs: '7. Bug',
};
const ALL = Object.keys(SUITE_NAMES);
// Admin areas that have real tasks in suite 4 (audit.mjs runTasks).
export const TASK_AREAS = { '/admin/products': 'san-pham', '/admin/inventory': 'kho', '/admin/categories': 'danh-muc', '/admin/orders': 'don-hang' };
const API_AREAS = [[/^src\/pages\/api\/admin\/(products|product-profile|nt-content|nt-media|media)/, 'san-pham'], [/^src\/pages\/api\/admin\/inventory/, 'kho'], [/^src\/pages\/api\/admin\/categor/, 'danh-muc'], [/^src\/pages\/api\/admin\/(orders|refunds)/, 'don-hang']];
const FEATURE_AREAS = { products: ['san-pham', 'kho'], categories: ['danh-muc'], orders: ['don-hang', 'kho'], media: ['san-pham'] };

// kiem-thu-chung = bộ dùng cho dự án khác, có bài tự kiểm riêng (kiem-thu-chung.yml).
const IGNORE = /^(docs\/|e2e\/kiem-thu-chung\/|\.github\/workflows\/kiem-thu-chung\.yml$|LICENSE$|\.gitignore$|.*\.md$)/;
// Shared by every page or by the checks themselves: run everything.
const FULL = /^(package(-lock)?\.json$|astro\.config\.|wrangler\.template\.jsonc$|theme\.config\.json$|tsconfig\.json$|src\/(middleware|worker|config|store\.config|env\.d)\.ts$|e2e\/ux-audit\/|e2e\/package(-lock)?\.json$|\.github\/workflows\/(danh-gia|bao-mat)\.yml$|scripts\/(render-wrangler-config\.py|theme-sync\.mjs|theme-css\.mjs|themes\.mjs)$)/;
const ATTACK_FILES = /^(e2e\/security\/|migrations\/|src\/features\/(auth|orders|storage|secrets|payments|refunds|customers)\/|src\/features\/media\/upload|src\/pages\/api\/|src\/pages\/admin\/(users|account|setup|login|logout)|src\/middleware\.ts$)/;
const ATTACK_WORDS = /\b(cost|cost_price|costPrice|gia_von)\b|giá vốn|permission|session|password|role/i;
const TEST_ONLY = /(\.test\.(ts|mjs|js)$|^tests?\/|^scripts\/test-)/;

const SRC_EXT = ['', '.ts', '.astro', '.mjs', '.js', '.css', '/index.ts', '/index.astro'];

// ---- Đồ thị import trong src/ -------------------------------------------------------
function walk(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out); else if (/\.(astro|ts|mjs|js|css)$/.test(name)) out.push(p);
  }
  return out;
}
function themeId(root) {
  try { return JSON.parse(readFileSync(join(root, 'theme.config.json'), 'utf8')).theme ?? 'default'; } catch { return 'default'; }
}
export function importGraph(root) {
  const files = walk(join(root, 'src')).map((f) => relative(root, f));
  const set = new Set(files);
  const theme = themeId(root);
  const users = new Map(); // file → files that import it
  const re = /(?:import|export)\s[^'"]*?from\s*['"]([^'"]+)['"]|import\s*\(?\s*['"]([^'"]+)['"]|@import\s+['"]([^'"]+)['"]/g;
  for (const f of files) {
    const text = readFileSync(join(root, f), 'utf8');
    for (const m of text.matchAll(re)) {
      const spec = m[1] ?? m[2] ?? m[3];
      let base;
      if (spec.startsWith('.')) base = normalize(join(dirname(f), spec));
      else if (spec.startsWith('#theme/')) base = `src/themes/${theme}/${spec.slice(7)}`;
      else continue;
      const hit = SRC_EXT.map((e) => base + e).find((c) => set.has(c));
      if (!hit) continue;
      if (!users.has(hit)) users.set(hit, new Set());
      users.get(hit).add(f);
    }
  }
  return { files, users };
}
const isPage = (f) => f.startsWith('src/pages/') && !f.startsWith('src/pages/api/') && /\.astro$/.test(f);
// A helper that the layout also imports (stock counts, the session, settings…)
// would otherwise "reach" every page through the layout. Follow the layout only
// when the change is the layout itself or only the layout uses it.
export function pagesUsing(graph, file, throughLayouts = file.startsWith('src/layouts/')) {
  const seen = new Set([file]); const queue = [file]; const pages = new Set(); let viaLayout = false;
  while (queue.length) {
    const f = queue.shift();
    if (isPage(f)) pages.add(f);
    for (const u of graph.users.get(f) ?? []) {
      if (seen.has(u)) continue;
      if (!throughLayouts && u.startsWith('src/layouts/')) { viaLayout = true; continue; }
      seen.add(u); queue.push(u);
    }
  }
  if (!pages.size && viaLayout) return pagesUsing(graph, file, true);
  return [...pages];
}
/** src/pages/admin/products/[id]/edit.astro → /admin/products ; admin/index → =/admin ; index → =/ */
export function pageUrl(f) {
  let p = f.replace(/^src\/pages/, '').replace(/\.astro$/, '').replace(/\/index$/, '');
  const dyn = p.indexOf('/[');
  if (dyn >= 0) p = p.slice(0, dyn);
  if (p === '' ) return '=/';
  if (p === '/admin') return '=/admin';
  if (p === '/product') return '/products'; // old URL, redirects
  return p;
}

// ---- Loại thay đổi trong 1 file --------------------------------------------------
const stripComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/<!--[\s\S]*?-->/g, '').replace(/(^|[^:'"`])\/\/[^\n]*/g, '$1');
const classes = (s) => [...s.matchAll(/\b(?:class|className|class:list|style)\s*=\s*(?:"([^"]*)"|'([^']*)'|\{`([^`]*)`\})/g)].map((m) => m.slice(1).join('')).join(' ').split(/\s+/).filter(Boolean).sort().join(' ');
const tags = (s) => [...s.matchAll(/<\/?([a-zA-Z][\w.-]*)/g)].map((m) => m[1]).join(',');
const strip = (s) => stripComments(s)
  .replace(/'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"|`(?:\\.|[^`\\])*`/g, '""'); // text inside strings does not count
const codeOnly = (s) => strip(s).replace(/\s+/g, '');
// In markup, the words between tags/expressions do not count either.
const markupCode = (s) => strip(s).replace(/([>}])[^<>{}]*(?=[<{])/g, '$1').replace(/\s+/g, '');
const astroCode = (s) => {
  const fm = s.match(/^---\n([\s\S]*?)\n---/)?.[1] ?? '';
  const scripts = [...s.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]).join('\n');
  return codeOnly(fm + '\n' + scripts);
};
const markup = (s) => s.replace(/^---\n[\s\S]*?\n---/, '').replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, '');

/** What kind of change: { text, style, logic } (several can be true). New/removed file = all. */
export function changeKind(path, before, after) {
  if (before == null || after == null) return { text: true, style: /\.(astro|css)$/.test(path), logic: !/\.css$/.test(path), added: before == null };
  if (/\.css$/.test(path)) return { text: false, style: codeOnly(before) !== codeOnly(after) || before !== after, logic: false };
  const k = { text: before !== after, style: false, logic: false };
  if (path.endsWith('.astro')) {
    const [mb, ma] = [markup(before), markup(after)];
    k.style = classes(mb) !== classes(ma) || tags(mb) !== tags(ma) || /<style\b[\s\S]*<\/style>/.exec(mb)?.[0] !== /<style\b[\s\S]*<\/style>/.exec(ma)?.[0];
    // Logic = frontmatter/<script> code changed, or (same tags and classes) the
    // markup's attributes/{expressions} changed. A new column (new tags) is a
    // layout change, not logic, unless the frontmatter changed too.
    const noStyle = (s) => markupCode(s.replace(/<style\b[\s\S]*?<\/style>/g, ''));
    k.logic = astroCode(before) !== astroCode(after) || (!k.style && noStyle(mb) !== noStyle(ma));
  } else {
    k.style = classes(before) !== classes(after);
    k.logic = codeOnly(before) !== codeOnly(after);
  }
  return k;
}

// ---- Quyết định -------------------------------------------------------------------
/**
 * changes: [{ path, before, after }] (before/after = file text, null when added/removed)
 * Returns { suites:Set, pages:Set|null (null = all), tasks:Set|null, reasons:[] }
 */
export function select(changes, graph, prBody = '') {
  const suites = new Set(); const pages = new Set(); let allPages = false; const tasks = new Set(); let allTasks = false;
  const reasons = [];
  const why = (file, msg) => reasons.push(`\`${file}\`: ${msg}`);
  for (const { path, before, after } of changes) {
    if (IGNORE.test(path)) continue;
    if (FULL.test(path)) { ALL.forEach((s) => suites.add(s)); allPages = allTasks = true; why(path, 'dùng chung cả web hoặc là chính bộ kiểm thử → chạy đủ'); continue; }
    if (TEST_ONLY.test(path)) { suites.add('code'); why(path, 'chỉ là kiểm thử → 5'); continue; }
    if (/^\.github\/workflows\/daily-web-check\.yml$|^e2e\/daily\//.test(path)) { why(path, 'lượt kiểm tra sáng có workflow riêng'); continue; }
    if (/^e2e\/security\/|^\.github\//.test(path)) { if (ATTACK_FILES.test(path)) { suites.add('attack'); why(path, 'bộ tấn công → 6b'); } else why(path, 'quy trình CI, không đụng web'); continue; }
    if (/^migrations\//.test(path)) { ['function', 'code', 'attack'].forEach((s) => suites.add(s)); allTasks = true; why(path, 'đổi cấu trúc CSDL → 4 (mọi việc thật), 5, 6b'); continue; }
    if (/^(public|e2e\/fixtures)\//.test(path)) { suites.add('phone'); suites.add('desktop'); allPages = true; why(path, 'ảnh/tệp tĩnh → 1, 3'); continue; }
    if (!path.startsWith('src/')) { suites.add('code'); why(path, 'ngoài web → 5'); continue; }

    const kind = changeKind(path, before, after);
    if (!kind.text && !kind.style && !kind.logic) { why(path, 'chỉ đổi chú thích/khoảng trắng'); continue; }
    const used = pagesUsing(graph, path);
    const urls = [...new Set(used.map(pageUrl))];
    const ui = /\.(astro|css)$/.test(path);
    const parts = [];
    // A .ts file no page imports (API route, server helper) has nothing to look at:
    // only its tasks, code and attacks. A UI file no page imports → check every page.
    if (urls.length || ui) {
      if (!urls.length) allPages = true; else urls.forEach((u) => pages.add(u));
      suites.add('phone'); suites.add('desktop'); parts.push('1, 3');
    }
    if (kind.style && (urls.length || ui)) { suites.add('aesthetic'); parts.push('2 (đổi giao diện)'); }
    if (kind.logic) {
      suites.add('code'); parts.push('5');
      const areas = new Set();
      // The layout reaches every page; its own logic (menu, header) has no task.
      if (!path.startsWith('src/layouts/')) for (const u of urls) for (const [pre, a] of Object.entries(TASK_AREAS)) if (u === pre || u.startsWith(pre + '/')) areas.add(a);
      for (const [re, a] of API_AREAS) if (re.test(path)) areas.add(a);
      const feat = path.match(/^src\/features\/([^/]+)\//)?.[1];
      for (const a of FEATURE_AREAS[feat] ?? []) areas.add(a);
      if (areas.size) { suites.add('function'); areas.forEach((a) => tasks.add(a)); parts.push(`4 (${[...areas].join(', ')})`); }
    }
    // Only the lines that changed count for the sensitive words.
    const lb = new Set((before ?? '').split('\n')), la = new Set((after ?? '').split('\n'));
    const diffText = [...la].filter((l) => !lb.has(l)).concat([...lb].filter((l) => !la.has(l))).join('\n');
    if (ATTACK_FILES.test(path) && (kind.logic || kind.added) || (kind.logic && ATTACK_WORDS.test(diffText) && /^src\/(features|pages)\//.test(path))) {
      suites.add('attack'); parts.push('6b');
      if (/^src\/(features\/auth|middleware)/.test(path)) { suites.add('security'); parts.push('6'); }
    }
    if (!parts.length) { why(path, 'không trang nào dùng, không đổi xử lý'); continue; }
    const where = !urls.length ? (ui ? 'mọi trang' : 'không trang nào (chỉ xử lý)') : urls.length > 8 ? `${urls.length} trang` : urls.map((u) => u.replace(/^=/, '')).join(', ');
    why(path, `${kind.logic ? (kind.added ? 'file mới' : 'đổi xử lý') : kind.style ? 'đổi giao diện' : 'chỉ đổi chữ'} → ${parts.join(', ')} · trang: ${where}`);
  }
  // Mô tả PR chỉ được THÊM phần.
  const add = prBody.match(/^\s*Kiểm thử( thêm)?\s*:\s*(.+)$/im)?.[2] ?? '';
  if (/đầy đủ|tất cả|full/i.test(add)) { ALL.forEach((s) => suites.add(s)); allPages = allTasks = true; reasons.push('Mô tả PR yêu cầu chạy đủ.'); }
  else if (add) {
    const words = { 'điện thoại': 'phone', 'thẩm mỹ': 'aesthetic', 'máy tính': 'desktop', 'chức năng': 'function', 'hiệu quả': 'code', 'tấn công': 'attack', 'bảo mật': 'attack', 'bug': 'bugs', 'lỗi': 'bugs' };
    for (const [w, s] of Object.entries(words)) if (add.toLowerCase().includes(w)) { suites.add(s); if (s === 'function' && !tasks.size) allTasks = true; reasons.push(`Mô tả PR thêm: ${SUITE_NAMES[s]}.`); }
  }
  if (suites.has('bugs')) allPages = true;
  return { suites, pages: allPages ? null : pages, tasks: allTasks ? null : tasks, reasons };
}

// ---- Chạy từ dòng lệnh ------------------------------------------------------------
function cli() {
  const arg = (n, f) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : f; };
  const baseRef = arg('base-ref', 'origin/demo-vnd-ceramics');
  const git = (...a) => execFileSync('git', a, { encoding: 'utf8', maxBuffer: 64 << 20 });
  const mergeBase = git('merge-base', baseRef, 'HEAD').trim();
  const names = git('diff', '--name-only', mergeBase, 'HEAD').split('\n').filter(Boolean);
  const show = (ref, p) => { try { return execFileSync('git', ['show', `${ref}:${p}`], { encoding: 'utf8', maxBuffer: 64 << 20, stdio: ['ignore', 'pipe', 'ignore'] }); } catch { return null; } };
  const changes = names.map((path) => ({ path, before: show(mergeBase, path), after: existsSync(path) ? readFileSync(path, 'utf8') : null }));
  const r = select(changes, importGraph(process.cwd()), process.env.PR_BODY ?? '');
  const audit = ['phone', 'aesthetic', 'desktop', 'function', 'security', 'bugs'].filter((s) => r.suites.has(s));
  const out = {
    suites: audit.join(','),
    browser: String(audit.length > 0),
    code: String(r.suites.has('code')),
    attack: String(r.suites.has('attack')),
    write: String(r.suites.has('function') || r.suites.has('security')),
    pages: r.pages ? [...r.pages].sort().join(',') : '',
    tasks: r.tasks ? [...r.tasks].sort().join(',') : '',
  };
  const chosen = ALL.filter((s) => r.suites.has(s));
  const md = [
    `### Phần kiểm thử được chọn theo file bị sửa`,
    chosen.length ? `Chạy: **${chosen.map((s) => SUITE_NAMES[s]).join(' · ')}**` : 'Không có phần nào cần chạy (chỉ sửa tài liệu/CI).',
    out.pages ? `Chỉ các trang: ${out.pages.split(',').map((p) => '`' + p.replace(/^=/, '') + '`').join(', ')}` : (out.browser === 'true' ? 'Trang: tất cả' : ''),
    out.tasks ? `Việc thật: ${out.tasks}` : '',
    ``, `<details><summary>Lý do từng file (${names.length} file)</summary>`, ``, ...r.reasons.map((x) => `- ${x}`), ``, `</details>`,
    ``, `Bộ 7 (bug) và bộ đầy đủ chạy mỗi sáng trên web thật.`,
  ].filter((l) => l !== '').join('\n');
  const gh = arg('github-output', process.env.GITHUB_OUTPUT);
  if (gh) appendFileSync(gh, Object.entries(out).map(([k, v]) => `${k}=${v}`).join('\n') + '\n');
  const sum = arg('summary', process.env.GITHUB_STEP_SUMMARY);
  if (sum) appendFileSync(sum, md + '\n\n');
  console.log(md); console.log(JSON.stringify(out));
}
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) cli();
