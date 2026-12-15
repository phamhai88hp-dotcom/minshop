#!/usr/bin/env node
/**
 * Phần chấm trên mã nguồn của bộ đánh giá (không cần trình duyệt):
 *   - Hiệu quả sửa code: số dòng, số file, thư viện, dung lượng JS/CSS, kiểm thử,
 *     lỗi kiểu, mã lặp — so với nhánh gốc (mặc định origin/demo-vnd-ceramics).
 *   - Bảo mật (phần tĩnh): khoá bí mật lộ trong repo, thư viện có lỗ hổng
 *     (npm audit), SQL ghép chuỗi, HTML chèn thẳng.
 *   - Bug (phần tĩnh): kiểm thử hỏng, lỗi kiểu, chữ tiếng Anh còn sót trong
 *     giao diện Admin (cả nhánh hiếm khi hiện).
 *
 *   node e2e/ux-audit/code.mjs --out /tmp/danh-gia [--base-ref origin/demo-vnd-ceramics]
 *        [--skip-tests]   (dùng khi vừa chạy kiểm thử xong, không chạy lại)
 *
 * Chạy ở thư mục gốc repo. Không ghi gì vào repo, không in giá trị khoá bí mật.
 */
import { execSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync, rmSync } from 'node:fs';
import { join, relative } from 'node:path';

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : fallback;
};
const OUT = arg('out', '/tmp/danh-gia');
const BASE_REF = arg('base-ref', 'origin/demo-vnd-ceramics');
const SKIP_TESTS = process.argv.includes('--skip-tests');
const ROOT = process.cwd();
mkdirSync(OUT, { recursive: true });

const sh = (cmd, cwd = ROOT) => spawnSync('bash', ['-lc', cmd], { cwd, encoding: 'utf8', maxBuffer: 64 << 20 });
const walk = (dir, out = []) => {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name.startsWith('.')) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
};
const SRC_EXT = /\.(ts|mjs|js|astro|css)$/;
const GENERATED = /(\.generated\.|\/generated\/|theme-css\.)/;

/** Size and shape of the code under one checkout. */
function codeMetrics(root) {
  const files = walk(join(root, 'src')).filter((f) => SRC_EXT.test(f) && !GENERATED.test(f));
  const prod = files.filter((f) => !/\.test\.ts$/.test(f));
  let lines = 0;
  const classCounts = new Map();
  for (const f of prod) {
    const text = readFileSync(f, 'utf8');
    lines += text.split('\n').length;
    for (const m of text.matchAll(/class(?:Name)?=["']([^"'{}]{30,})["']/g)) {
      const key = m[1].trim().split(/\s+/).sort().join(' ');
      classCounts.set(key, (classCounts.get(key) ?? 0) + 1);
    }
  }
  // A long class list written 3+ times is a component or shared class waiting to happen.
  let repeatedClassUses = 0;
  for (const n of classCounts.values()) if (n >= 3) repeatedClassUses += n;
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  const apiEndpoints = walk(join(root, 'src/pages/api')).filter((f) => /\.ts$/.test(f)).length;
  const testFiles = files.length - prod.length;
  return {
    files: prod.length,
    lines,
    testFiles,
    dependencies: Object.keys(pkg.dependencies ?? {}).length,
    devDependencies: Object.keys(pkg.devDependencies ?? {}).length,
    apiEndpoints,
    repeatedClassUses,
  };
}

function bundleKB(root) {
  const dir = join(root, 'dist/client');
  if (!existsSync(dir)) return null;
  let js = 0, css = 0;
  for (const f of walk(dir)) {
    if (f.endsWith('.js')) js += statSync(f).size;
    if (f.endsWith('.css')) css += statSync(f).size;
  }
  return { jsKB: Math.round(js / 1024), cssKB: Math.round(css / 1024) };
}

// ---- Current checkout and base branch ----------------------------------------
const now = { ...codeMetrics(ROOT), bundle: bundleKB(ROOT) };
let base = null;
const baseDir = '/tmp/danh-gia-base-checkout';
try {
  rmSync(baseDir, { recursive: true, force: true });
  execSync(`git worktree add --detach ${baseDir} ${BASE_REF}`, { stdio: 'ignore' });
  base = codeMetrics(baseDir);
} catch {
  base = null;
} finally {
  sh(`git worktree remove --force ${baseDir}`);
}

// ---- Tests and type check ---------------------------------------------------
let tests = null, typeErrors = null;
if (!SKIP_TESTS) {
  const t = sh('npx vitest run --reporter=json --outputFile=/tmp/danh-gia-vitest.json >/dev/null 2>&1; cat /tmp/danh-gia-vitest.json');
  try {
    const j = JSON.parse(t.stdout);
    tests = { total: j.numTotalTests, passed: j.numPassedTests, failed: j.numFailedTests, failedNames: j.testResults.flatMap((r) => r.assertionResults.filter((a) => a.status === 'failed').map((a) => `${relative(ROOT, r.name)}: ${a.fullName}`)).slice(0, 10) };
  } catch {
    tests = { total: 0, passed: 0, failed: 1, failedNames: ['Không chạy được bộ kiểm thử'] };
  }
  const c = sh('npx astro check 2>&1 | tail -5');
  const m = c.stdout.match(/(\d+)\s+errors?/);
  typeErrors = m ? Number(m[1]) : -1; // -1: astro check did not run
}

// ---- Security (static) ------------------------------------------------------
const SECRET_PATTERNS = [
  ['Khoá AWS', /AKIA[0-9A-Z]{16}/],
  ['Khoá Stripe thật', /sk_live_[0-9a-zA-Z]{16,}/],
  ['Khoá Stripe thử', /sk_test_[0-9a-zA-Z]{16,}/],
  ['Khoá Google API', /AIza[0-9A-Za-z_-]{35}/],
  ['Khoá Google AI mới', /\bAQ\.Ab[0-9A-Za-z_.-]{20,}/],
  ['Token GitHub', /\bgh[pousr]_[0-9A-Za-z]{30,}/],
  ['Khoá Groq', /\bgsk_[0-9A-Za-z]{30,}/],
  ['Khoá riêng (private key)', /-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----/],
  ['Token Cloudflare', /\b(cf|CF)[_-]?(api)?[_-]?token\s*[:=]\s*['"][0-9A-Za-z_-]{30,}['"]/],
  ['Mật khẩu ghi thẳng', /\b(password|passwd|mat_khau)\s*[:=]\s*['"][^'"\s]{8,}['"]/i],
];
const tracked = execSync('git ls-files', { encoding: 'utf8' }).split('\n').filter((f) => f && !/(^|\/)(package-lock\.json|.*\.(png|jpg|jpeg|webp|mov|mp4|ico|woff2?|pdf))$/i.test(f));
const secrets = [];
for (const f of tracked) {
  let text;
  try { text = readFileSync(join(ROOT, f), 'utf8'); } catch { continue; }
  if (text.length > 2_000_000) continue;
  text.split('\n').forEach((line, i) => {
    for (const [label, re] of SECRET_PATTERNS) {
      if (!re.test(line)) continue;
      // Test fixtures and placeholders are not leaks.
      if (/(example|placeholder|dummy|fake|test-only|xxxx|\.test\.|fixture|localtest)/i.test(f + line)) continue;
      secrets.push(`${label} — ${f}:${i + 1}`); // the value itself is never printed
    }
  });
}

let npmAudit = null;
{
  const a = sh('npm audit --omit=dev --json 2>/dev/null');
  try {
    const v = JSON.parse(a.stdout).metadata?.vulnerabilities ?? {};
    npmAudit = { critical: v.critical ?? 0, high: v.high ?? 0, moderate: v.moderate ?? 0, low: v.low ?? 0 };
  } catch {
    npmAudit = null; // registry unreachable: reported as "không kiểm tra được"
  }
}

const srcFiles = walk(join(ROOT, 'src')).filter((f) => SRC_EXT.test(f) && !/\.test\.ts$/.test(f));
const sqlInterp = [], rawHtml = [];
for (const f of srcFiles) {
  const text = readFileSync(f, 'utf8');
  // prepare(`... ${x} ...`) with something other than a placeholder/number list is SQL built from strings.
  for (const m of text.matchAll(/prepare\(\s*`([^`]*)`/g)) {
    const interps = [...m[1].matchAll(/\$\{([^}]+)\}/g)].map((x) => x[1].trim());
    const risky = interps.filter((x) => !/^[A-Z][A-Z0-9_]+$/.test(x) && !/(placeholders?|marks|qs|cols?|columns|where|clause|sets?|order|limit|fields|table|join|cases|guard|sql|ph\b|\?|\.map\(|\.join\()/i.test(x));
    if (risky.length) sqlInterp.push(`${relative(ROOT, f)}: \${${risky[0]}}`);
  }
  for (const m of text.matchAll(/set:html=\{([^}]+)\}/g)) {
    // *Html values come from renderMarkdown() (html: false, see AGENTS.md invariant 11).
    if (!/(render|markdown|sanitize|safe|json|escape|svg|icon|html)/i.test(m[1])) rawHtml.push(`${relative(ROOT, f)}: set:html={${m[1].slice(0, 40)}}`);
  }
}

// ---- Bugs (static): English left in Admin templates ----------------------------
const EN = /\b(the|and|your|this|could|not|never|cannot|please|reached|saved|appear|arrived|order|orders|records?|payment|failed|error|save|edit|delete|cancel|enabled|disabled|override)\b/i;
const VI = /[àáảãạăâđèéẻẽẹêìíỉĩịòóỏõọôơùúủũụưỳýỷỹỵ]/i;
const OK = /(Stripe|Shippo|Resend|Turnstile|Cloudflare|Google|Drive|Gemini|Groq|Supabase|Facebook|TikTok|Shopee|Zalo|Excel|CSV|PDF|SKU|URL|API|Email)/g;
const englishInUi = [];
for (const f of walk(join(ROOT, 'src/pages/admin')).concat(walk(join(ROOT, 'src/features'))).filter((f) => f.endsWith('.astro'))) {
  const text = readFileSync(f, 'utf8')
    .replace(/<script[\s\S]*?<\/script>/g, '')
    .replace(/<style[\s\S]*?<\/style>/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/<!--[\s\S]*?-->/g, '');
  // Only text between tags (what a person reads), not attributes or code.
  const body = text.split('---').slice(2).join('---') || text;
  for (const m of body.matchAll(/>([^<>{}]{3,})</g)) {
    const t = m[1].trim().replace(/\s+/g, ' ');
    if (!t || VI.test(t)) continue;
    if (EN.test(t.replace(OK, '')) && t.split(' ').length >= 1) englishInUi.push(`${relative(ROOT, f)}: “${t.slice(0, 60)}”`);
  }
}

// Error messages the server sends back to an Admin or shop form (fail('…'),
// { error: '…' }). One-word machine replies ("Not found") are for programs.
// Programs-only JSON APIs and operator config checks are exempt.
const MACHINE = /(src\/pages\/api\/(checkout|internal\/|products\/)|auth\/accessGate)/;
for (const f of walk(join(ROOT, 'src')).filter((f) => /\.ts$/.test(f) && !/\.test\.ts$/.test(f) && !MACHINE.test(f))) {
  const text = readFileSync(f, 'utf8');
  for (const m of text.matchAll(/(?:fail\(|error:\s*|message:\s*)(['`])([^'`]{12,}?)\1/g)) {
    const t = m[2];
    if (VI.test(t) || t.split(' ').length < 3 || /^\$\{/.test(t)) continue;
    if (EN.test(t.replace(OK, '')) || /^[A-Z][a-z]+ [a-z]+ /.test(t)) englishInUi.push(`${relative(ROOT, f)}: “${t.slice(0, 60)}”`);
  }
}

// ---- Scores ----------------------------------------------------------------
const pen = () => {
  const issues = [];
  let s = 100;
  return { hit: (pts, msg) => { if (pts > 0) { s -= pts; issues.push(msg); } }, done: () => ({ score: Math.max(0, Math.round(s)), issues }) };
};

const eff = pen();
if (tests && tests.failed) eff.hit(Math.min(30, 5 * tests.failed), `${tests.failed} kiểm thử hỏng`);
if (typeErrors === -1) eff.hit(10, 'Không chạy được astro check (kiểm lỗi kiểu)');
if (typeErrors > 0) eff.hit(Math.min(20, 2 * typeErrors), `${typeErrors} lỗi kiểu (astro check)`);
eff.hit(Math.min(15, Math.round(now.repeatedClassUses / 80)), `${now.repeatedClassUses} chỗ lặp lại cùng một chuỗi class dài (nên gom thành class/thành phần dùng chung)`);
if (now.bundle && now.bundle.jsKB > 300) eff.hit(5, `JS gửi xuống trình duyệt ${now.bundle.jsKB} KB (> 300 KB)`);
if (now.bundle && now.bundle.cssKB > 150) eff.hit(5, `CSS ${now.bundle.cssKB} KB (> 150 KB)`);
if (base) {
  if (now.lines > base.lines * 1.15) eff.hit(5, `Mã tăng ${Math.round((now.lines / base.lines - 1) * 100)}% so với nhánh gốc`);
  if (now.repeatedClassUses > base.repeatedClassUses * 1.1) eff.hit(5, 'Mã lặp tăng so với nhánh gốc');
  if (now.dependencies > base.dependencies) eff.hit(3, `Thêm ${now.dependencies - base.dependencies} thư viện chạy trên web`);
  if (now.apiEndpoints > base.apiEndpoints) eff.hit(2, `Thêm ${now.apiEndpoints - base.apiEndpoints} đường API (thêm chỗ phải bảo vệ)`);
}

const sec = pen();
sec.hit(Math.min(60, 30 * secrets.length), `Khoá bí mật lộ trong repo: ${secrets.slice(0, 5).join('; ')}`);
if (npmAudit) {
  sec.hit(Math.min(30, 10 * npmAudit.critical + 5 * npmAudit.high), `Thư viện có lỗ hổng: ${npmAudit.critical} nghiêm trọng, ${npmAudit.high} cao`);
  sec.hit(Math.min(5, npmAudit.moderate), `${npmAudit.moderate} lỗ hổng mức trung bình trong thư viện`);
} else sec.hit(5, 'Không chạy được npm audit (không kiểm được thư viện)');
sec.hit(Math.min(15, 3 * sqlInterp.length), `SQL ghép chuỗi (nên dùng ?): ${sqlInterp.slice(0, 5).join('; ')}`);
sec.hit(Math.min(10, 2 * rawHtml.length), `Chèn HTML thô (nguy cơ XSS): ${rawHtml.slice(0, 5).join('; ')}`);

const bug = pen();
if (tests && tests.failed) bug.hit(Math.min(30, 5 * tests.failed), `Kiểm thử hỏng: ${tests.failedNames.join('; ')}`);
if (typeErrors > 0) bug.hit(Math.min(20, 2 * typeErrors), `${typeErrors} lỗi kiểu`);
bug.hit(Math.min(10, englishInUi.length), `${englishInUi.length} câu tiếng Anh còn trong giao diện Admin: ${englishInUi.slice(0, 6).join('; ')}`);

const result = {
  baseRef: BASE_REF,
  now, base, tests, typeErrors, npmAudit,
  secrets, sqlInterp, rawHtml, englishInUi,
  suites: { code: eff.done(), securityStatic: sec.done(), bugStatic: bug.done() },
};
writeFileSync(join(OUT, 'code.json'), JSON.stringify(result, null, 2));
for (const [k, v] of Object.entries(result.suites)) console.log(`${String(v.score).padStart(3)}  ${k}${v.issues.length ? ' — ' + v.issues.join(' | ') : ''}`);
