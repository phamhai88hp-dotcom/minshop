// Đồ dùng chung cho các phần của bộ kiểm thử chung.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

export const TOOL_DIR = fileURLToPath(new URL('.', import.meta.url));
const require = createRequire(import.meta.url);

export const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 && process.argv[i + 1] !== undefined ? process.argv[i + 1] : fallback;
};
export const flag = (name) => process.argv.includes(`--${name}`);

/** Chạy một chương trình với danh sách tham số (không qua shell). */
export const run = (cmd, args, opts = {}) =>
  spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: 128 << 20, timeout: 10 * 60_000, ...opts });

/** Bắt đầu từ 100, trừ dần, ghi lý do. */
export function penalty() {
  const issues = [];
  let s = 100;
  return {
    hit(points, message) { if (points > 0) { s -= points; issues.push(message); } },
    done: () => ({ score: Math.max(0, Math.round(s)), issues }),
  };
}

export const median = (xs) => {
  const v = xs.filter((x) => x != null).sort((a, b) => a - b);
  return v.length ? v[Math.floor((v.length - 1) / 2)] : null;
};
export const quantile = (xs, q) => {
  const v = [...xs].sort((a, b) => a - b);
  return v.length ? v[Math.min(v.length - 1, Math.floor(v.length * q))] : null;
};

// Thư mục máy tự sinh ra: không phải mã của dự án.
const SKIP_DIR = /^(node_modules|dist|build|out|coverage|vendor|target|Library|Temp|Obj|Logs|DerivedData|Pods|__pycache__|venv|\.[^.].*)$/;

/** Mọi file của dự án: theo git nếu có, nếu không thì đọc thư mục. Đường dẫn tương đối, dùng dấu "/". */
export function projectFiles(root) {
  const git = run('git', ['-C', root, 'ls-files', '-z', '--cached', '--others', '--exclude-standard']);
  if (git.status === 0 && git.stdout) {
    return [...new Set(git.stdout.split('\0'))].filter((f) => f && existsSync(join(root, f)) && statSync(join(root, f)).isFile());
  }
  const out = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      const st = statSync(p);
      if (st.isDirectory()) { if (!SKIP_DIR.test(name)) walk(p); } else out.push(relative(root, p).replaceAll('\\', '/'));
    }
  };
  walk(root);
  return out;
}

export const readText = (path, max = 3_000_000) => {
  try { return statSync(path).size > max ? '' : readFileSync(path, 'utf8'); } catch { return ''; }
};
export const readJson = (path) => { try { return JSON.parse(readFileSync(path, 'utf8')); } catch { return null; } };

const PLAYWRIGHT = ['playwright', '@playwright/test', join(TOOL_DIR, '../node_modules/@playwright/test')];
export function loadPlaywright() {
  for (const id of PLAYWRIGHT) {
    try { return require(id); } catch { /* thử chỗ tiếp theo */ }
  }
  throw new Error('Máy này chưa có Playwright. Chạy trong thư mục kiem-thu-chung: npm i --no-save playwright && npx playwright install chromium');
}
/** Mở Chromium. Nếu Playwright không khớp trình duyệt cài sẵn trên máy thì chỉ thẳng tới trình duyệt đó. */
export async function launch(options = {}) {
  const { chromium } = loadPlaywright();
  try { return await chromium.launch(options); } catch (e) {
    const path = [process.env.PW_CHROMIUM, '/opt/pw-browsers/chromium'].find((p) => p && existsSync(p));
    if (!path || !/Executable doesn't exist/.test(e.message)) throw e;
    return chromium.launch({ ...options, executablePath: path });
  }
}
export const axeSource = () => readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');

// Khoá bí mật. Không bao giờ in giá trị, chỉ in loại và chỗ thấy.
const SECRET_PATTERNS = [
  ['Khoá AWS', /AKIA[0-9A-Z]{16}/],
  ['Khoá Stripe thật', /sk_live_[0-9a-zA-Z]{16,}/],
  ['Khoá Stripe thử', /sk_test_[0-9a-zA-Z]{16,}/],
  ['Khoá Google mới', /\bAQ\.Ab[0-9A-Za-z_.-]{20,}/],
  ['Token GitHub', /\bgh[pousr]_[0-9A-Za-z]{30,}/],
  ['Khoá Groq', /\bgsk_[0-9A-Za-z]{30,}/],
  ['Khoá Anthropic', /\bsk-ant-[0-9A-Za-z_-]{30,}/],
  ['Khoá OpenAI', /\bsk-(proj-)?[0-9A-Za-z_-]{40,}/],
  ['Khoá Supabase bí mật', /\bsb_secret_[0-9A-Za-z_-]{20,}/],
  ['Khoá riêng', /-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----\s*(\\n)?[A-Za-z0-9+/]{20}/],
];
const JWT = /\beyJ[A-Za-z0-9_-]{10,}\.(eyJ[A-Za-z0-9_-]{10,})\.[A-Za-z0-9_-]{10,}/g;
const GOOGLE_KEY = /AIza[0-9A-Za-z_-]{35}/;

/** Trả về { secrets, notes }: notes là khoá được phép công khai nhưng cần giới hạn quyền. */
export function findSecrets(text) {
  const secrets = new Set(), notes = new Set();
  for (const [label, re] of SECRET_PATTERNS) if (re.test(text)) secrets.add(label);
  for (const m of text.matchAll(JWT)) {
    try {
      const role = JSON.parse(Buffer.from(m[1], 'base64url').toString()).role;
      if (role === 'service_role') secrets.add('Khoá Supabase service_role (toàn quyền dữ liệu)');
    } catch { /* không phải JWT đọc được */ }
  }
  if (GOOGLE_KEY.test(text)) notes.add('Khoá Google/Firebase: chỉ an toàn nếu đã giới hạn tên miền và API; khoá Gemini thì không được để ở đây');
  return { secrets: [...secrets], notes: [...notes] };
}
