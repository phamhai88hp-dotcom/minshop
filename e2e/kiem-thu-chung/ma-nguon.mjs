// Phần chấm trên mã nguồn: kiểm thử, lỗi kiểu, code thừa, khoá lộ, thư viện, và soi tĩnh app/game.
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, extname, join } from 'node:path';
import { TOOL_DIR, findSecrets, penalty, projectFiles, readJson, readText, run } from './lib.mjs';

const CODE = /\.(m?[jt]sx?|cjs|cts|mts|astro|vue|svelte|css|scss|html?|py|cs|gd|dart|kt|java|swift)$/;
const TEXT = /\.(m?[jt]sx?|cjs|cts|mts|astro|vue|svelte|s?css|less|html?|py|cs|gd|dart|kts?|java|swift|json|jsonc|ya?ml|toml|xml|md|mdx|txt|sql|sh|gradle|plist|tscn|tres|godot|pro|webmanifest|svg|atlas|fnt|tmx|tsx|env\.example)$/;
const ASSET = /\.(png|jpe?g|webp|gif|avif|bmp|psd|tga|tiff?|mp3|wav|ogg|m4a|flac|mp4|webm|mov|glb|gltf|fbx|obj|ttf|otf|woff2?)$/i;
const TESTISH = /(\.(test|spec)\.|(^|\/)(tests?|__tests__|e2e|spec|fixtures?|mocks?|stories)\/|\.stories\.|\.d\.[cm]?ts$)/;
const MINIFIED = /(\.min\.(js|css)$|package-lock\.json$|yarn\.lock$|pnpm-lock)/;
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const kb = (n) => Math.round(n / 1024);

// ---- Kiểm thử và lỗi kiểu ---------------------------------------------------------
function testsAndTypes(root, { skipTests }) {
  const pkg = readJson(join(root, 'package.json'));
  const r = { tests: null, types: null, unmeasured: [] };
  if (!pkg) { r.unmeasured.push('Kiểm thử và lỗi kiểu: dự án không có package.json, phải tự chạy lệnh kiểm thử của nó'); return r; }
  if (!existsSync(join(root, 'node_modules')) && Object.keys({ ...pkg.dependencies, ...pkg.devDependencies }).length) {
    r.unmeasured.push('Kiểm thử và lỗi kiểu: chưa cài thư viện (npm ci)');
    return r;
  }
  const script = pkg.scripts?.test;
  if (skipTests) r.unmeasured.push('Kiểm thử: đã bỏ qua theo yêu cầu (--skip-tests)');
  else if (!script || /no test specified/.test(script)) r.tests = { exists: false };
  else {
    const t = run('npm', ['test', '--silent'], { cwd: root, env: { ...process.env, CI: '1' } });
    r.tests = { exists: true, ok: t.status === 0, tail: `${t.stdout}\n${t.stderr}`.replace(/\x1b\[[0-9;]*m/g, '').trim().split('\n').slice(-12).join('\n') };
  }
  const bin = (n) => existsSync(join(root, 'node_modules/.bin', n));
  const cmd = bin('astro') && bin('astro-check') ? ['astro', 'check'] : bin('vue-tsc') ? ['vue-tsc', '--noEmit'] : bin('tsc') && existsSync(join(root, 'tsconfig.json')) ? ['tsc', '--noEmit'] : null;
  if (cmd) {
    const t = run(join(root, 'node_modules/.bin', cmd[0]), cmd.slice(1), { cwd: root });
    const out = t.stdout + t.stderr;
    const errors = (out.match(/error(\x1b\[[0-9;]*m)*\s*(\x1b\[[0-9;]*m)*(TS|ts\()\d+/g) ?? []).length;
    r.types = { command: cmd.join(' '), errors: t.status === 0 ? 0 : Math.max(1, errors) };
  } else r.unmeasured.push('Lỗi kiểu: dự án không dùng TypeScript');
  return r;
}

// ---- Code thừa ------------------------------------------------------------------
/**
 * Công cụ tìm code thừa hay báo nhầm (file nạp qua đường dẫn, tên ghép lúc chạy, bí danh
 * import). Nên mỗi nghi vấn được soi lần hai: tên của nó còn xuất hiện ở đâu khác
 * trong dự án không. "chacChan" = không còn chỗ nào nhắc tới; "nghiNgo" = phải mở ra xem.
 * Chỉ "chacChan" bị trừ điểm.
 */
export function deadCode(root, files) {
  const out = { chacChan: [], nghiNgo: [], exportThua: [], thuVienThua: [], trungLap: null, unmeasured: [], notes: [] };
  const texts = new Map(files.filter((f) => TEXT.test(f) && !MINIFIED.test(f)).map((f) => [f, readText(join(root, f))]));
  const mentionedElsewhere = (re, self) => { for (const [f, t] of texts) if (f !== self && re.test(t)) return f; return null; };

  if (files.includes('package.json')) {
    const k = run(process.execPath, [join(TOOL_DIR, 'node_modules/knip/bin/knip.js'), '--directory', root, '--reporter', 'json', '--no-exit-code', '--no-progress'], { cwd: root });
    let j = null;
    try { j = JSON.parse(k.stdout.slice(k.stdout.indexOf('{'))); } catch { /* báo bên dưới */ }
    if (!j) out.unmeasured.push(`Code thừa JS/TS: knip không chạy được (${(k.stderr || '').split('\n')[0].slice(0, 160)})`);
    else {
      if (!existsSync(join(root, 'node_modules'))) out.notes.push('Chưa cài thư viện nên phần file thừa kém chính xác');
      if (/Error loading/.test(k.stderr)) out.notes.push(`knip không đọc được ${(k.stderr.match(/Error loading \S+/g) ?? []).join(', ').replaceAll('Error loading ', '')}, nên soi kỹ hơn trước khi xoá`);
      const known = new Set(files);
      for (const it of j.issues ?? []) {
        if (!known.has(it.file)) continue; // thư mục build, thư viện
        if ((it.files ?? []).length && !TESTISH.test(it.file)) {
          const name = basename(it.file), stem = name.slice(0, -extname(name).length);
          // index.ts, page.tsx… được gọi theo tên thư mục: không thể kết luận bằng tên.
          const generic = /^(index|main|page|layout|route|app|_.*)$/i.test(stem);
          const seen = mentionedElsewhere(new RegExp(`(^|[^\\w-])${esc(stem)}([^\\w-]|$)`, 'm'), it.file);
          (seen || generic ? out.nghiNgo : out.chacChan).push({ file: it.file, dong: texts.get(it.file)?.split('\n').length ?? 0, ...(seen ? { conNhacO: seen } : {}) });
        }
        if (TESTISH.test(it.file)) continue;
        for (const e of [...(it.exports ?? []), ...(it.types ?? [])]) {
          const uses = (texts.get(it.file)?.match(new RegExp(`\\b${esc(e.name)}\\b`, 'g')) ?? []).length;
          if (uses <= 1 && !mentionedElsewhere(new RegExp(`\\b${esc(e.name)}\\b`), it.file)) out.exportThua.push(`${it.file}:${e.line ?? '?'} ${e.name}`);
        }
      }
      for (const it of j.issues ?? []) for (const d of it.dependencies ?? []) {
        // Chỉ thư viện chạy thật; công cụ phát triển hay được gọi ngầm.
        const seen = mentionedElsewhere(new RegExp(`['"\`]${esc(d.name)}(/|['"\`])`), it.file);
        if (!seen) out.thuVienThua.push(d.name);
      }
    }
  }

  if (files.some((f) => f.endsWith('.py'))) {
    const v = run('python3', ['-I', '-m', 'vulture', root, '--min-confidence', '80', '--exclude', '*/venv/*,*/.venv/*,*/node_modules/*']);
    if (/No module named/.test(v.stderr ?? '') || v.error) out.unmeasured.push('Code thừa Python: chưa có vulture (pip install vulture)');
    else for (const line of v.stdout.split('\n').filter(Boolean)) out.exportThua.push(line.replace(`${root}/`, ''));
  }

  // Ảnh, âm thanh, phông chữ không còn chỗ nào nhắc tới (kiểm cả tên không đuôi, vì game hay ghép đuôi lúc chạy).
  const unity = files.some((f) => /ProjectSettings\/ProjectVersion\.txt$/.test(f));
  const assets = files.filter((f) => ASSET.test(f) && !TESTISH.test(f) && !/(^|\/)(docs?|\.github)\//.test(f));
  const guidText = unity ? files.filter((f) => /\.(unity|prefab|asset|mat|controller|anim|overrideController|spriteatlas(v2)?|playable|shadergraph|asmdef|fontsettings|mixer)$/.test(f)).map((f) => readText(join(root, f), 50_000_000)).join('\n') : '';
  out.taiNguyenThua = [];
  for (const f of assets) {
    if (unity) {
      // Resources, StreamingAssets, Addressables nạp bằng tên lúc chạy: không kết luận được.
      if (/\/(Resources|StreamingAssets|Editor|Plugins|Gizmos)\//.test(f)) continue;
      const guid = readText(join(root, `${f}.meta`)).match(/guid:\s*([0-9a-f]{32})/)?.[1];
      if (!guid || guidText.includes(guid)) continue;
    } else {
      if (/(^|\/)(favicon|apple-touch-icon|icon-?\d*|ic_launcher\w*|og[-_]?image)[^/]*$/i.test(f)) continue;
      const stem = basename(f).slice(0, -extname(f).length);
      const res = f.match(/\/res\/(drawable|mipmap|raw|font)[^/]*\//); // Android: gọi bằng R.drawable.ten
      const re = res ? new RegExp(`(R\\.${res[1]}\\.|@${res[1]}/)${esc(stem)}\\b`) : new RegExp(`(^|[^\\w-])${esc(stem.replace(/@\dx$/, ''))}([^\\w-]|$)`, 'm');
      if (mentionedElsewhere(re, f)) continue;
      // hero-1, hero-2… thường được ghép số lúc chạy.
      const base = stem.replace(/[-_]?\d+$/, '');
      if (!res && base !== stem && base.length > 2 && mentionedElsewhere(new RegExp(`(^|[^\\w-])${esc(base)}[-_]?(\\$\\{|['"\`]\\s*\\+|%)`), f)) continue;
    }
    out.taiNguyenThua.push({ file: f, kb: kb(statSync(join(root, f)).size) });
  }
  out.taiNguyenThua.sort((a, b) => b.kb - a.kb);
  out.taiNguyenNang = assets.map((f) => ({ file: f, kb: kb(statSync(join(root, f)).size) }))
    .filter((a) => a.kb > (/\.(mp4|webm|mov|mp3|ogg|m4a|wav|flac|glb|gltf|fbx|obj)$/i.test(a.file) ? 3000 : 500)).sort((a, b) => b.kb - a.kb).slice(0, 20);

  // Đoạn mã chép lại
  const tmp = mkdtempSync(join(tmpdir(), 'kiem-thu-lap-'));
  try {
    const src = files.some((f) => f.startsWith('src/')) ? join(root, 'src') : root;
    run(join(TOOL_DIR, 'node_modules/.bin/jscpd'), [src, '--reporters', 'json', '--output', tmp, '--min-tokens', '70', '--silent', '--ignore', '**/node_modules/**,**/dist/**,**/build/**,**/*.min.*,**/*.json,**/*.test.*,**/*.svg,**/*.md'], { cwd: root });
    const d = readJson(join(tmp, 'jscpd-report.json'));
    if (!d) out.unmeasured.push('Mã lặp: jscpd không chạy được');
    else out.trungLap = {
      phanTram: Math.round(d.statistics.total.percentage * 10) / 10,
      choLap: d.duplicates.sort((a, b) => b.lines - a.lines).slice(0, 10).map((x) => `${x.lines} dòng: ${x.firstFile.name}:${x.firstFile.start} = ${x.secondFile.name}:${x.secondFile.start}`),
    };
  } finally { rmSync(tmp, { recursive: true, force: true }); }

  const p = penalty();
  const list = (xs, f = (x) => x) => xs.slice(0, 6).map(f).join('; ') + (xs.length > 6 ? `; và ${xs.length - 6} mục nữa` : '');
  p.hit(Math.min(30, 3 * out.chacChan.length), `${out.chacChan.length} file không còn chỗ nào dùng: ${list(out.chacChan, (x) => x.file)}`);
  p.hit(Math.min(15, Math.ceil(out.exportThua.length / 2)), `${out.exportThua.length} hàm/kiểu không ai gọi: ${list(out.exportThua)}`);
  p.hit(Math.min(15, 5 * out.thuVienThua.length), `${out.thuVienThua.length} thư viện không dùng: ${list(out.thuVienThua)}`);
  const wasted = out.taiNguyenThua.reduce((a, x) => a + x.kb, 0);
  p.hit(Math.min(15, out.taiNguyenThua.length + Math.floor(wasted / 1024)), `${out.taiNguyenThua.length} ảnh/âm thanh không dùng (${wasted} KB): ${list(out.taiNguyenThua, (x) => x.file)}`);
  if (out.trungLap) p.hit(Math.min(20, Math.max(0, Math.round((out.trungLap.phanTram - 3) * 2))), `${out.trungLap.phanTram}% mã bị chép lại (nên ≤ 3%): ${list(out.trungLap.choLap.slice(0, 3))}`);
  return { ...out, ...p.done() };
}

// ---- Bảo mật phần tĩnh ------------------------------------------------------------
function staticSecurity(root, files) {
  const secrets = [], notes = new Set(), unmeasured = [];
  for (const f of files) {
    if (ASSET.test(f) || MINIFIED.test(f) || /(example|fixture|placeholder|\.test\.|\.spec\.)/i.test(f)) continue;
    readText(join(root, f), 2_000_000).split('\n').forEach((line, i) => {
      if (/(example|placeholder|dummy|fake|xxxx)/i.test(line)) return;
      const r = findSecrets(line);
      for (const s of r.secrets) secrets.push(`${s} ở ${f}:${i + 1}`);
      if (r.notes.length) notes.add(`${r.notes[0]} (${f}:${i + 1})`);
    });
  }
  // File .env bị git theo dõi là lộ dù bên trong là gì (trừ file mẫu).
  const tracked = run('git', ['-C', root, 'ls-files', '-z']).stdout?.split('\0') ?? [];
  const env = tracked.filter((f) => /(^|\/)\.(env|dev\.vars)(\.(local|production|development))?$/.test(f));
  let audit = null;
  if (files.includes('package-lock.json')) {
    try {
      const v = JSON.parse(run('npm', ['audit', '--omit=dev', '--json'], { cwd: root }).stdout).metadata.vulnerabilities;
      audit = { critical: v.critical, high: v.high, moderate: v.moderate };
    } catch { unmeasured.push('Lỗ hổng thư viện: npm audit không chạy được'); }
  } else if (files.includes('package.json')) unmeasured.push('Lỗ hổng thư viện: không có package-lock.json');
  const p = penalty();
  p.hit(Math.min(60, 30 * secrets.length), `Khoá bí mật nằm trong mã: ${secrets.slice(0, 5).join('; ')}`);
  p.hit(env.length ? 30 : 0, `File chứa khoá bị đưa lên git: ${env.join(', ')}`);
  if (audit) {
    p.hit(Math.min(30, 10 * audit.critical + 5 * audit.high), `Thư viện có lỗ hổng: ${audit.critical} nghiêm trọng, ${audit.high} cao`);
    p.hit(Math.min(5, audit.moderate), `${audit.moderate} lỗ hổng mức trung bình trong thư viện`);
  }
  return { ...p.done(), secrets, notes: [...notes].slice(0, 5), audit, unmeasured };
}

// ---- App/game không chạy được trong trình duyệt: chỉ soi mã -------------------------
export function nativeStatic(root, files, types) {
  const p = penalty(); const unmeasured = [];
  const native = types.filter((t) => ['unity', 'godot', 'flutter', 'android', 'ios', 'react-native'].includes(t));
  if (!native.length) return null;
  unmeasured.push(`FPS, bộ nhớ, pin và thời gian mở máy của ${native.join(', ')}: phải đo trên máy thật`);
  if (types.includes('unity')) {
    const hot = [];
    for (const f of files.filter((x) => x.endsWith('.cs') && !/\/(Editor|Plugins)\//.test(x))) {
      const t = readText(join(root, f));
      for (const m of t.matchAll(/void\s+(Update|FixedUpdate|LateUpdate)\s*\(\s*\)\s*\{/g)) {
        let i = m.index + m[0].length, depth = 1;
        const from = i;
        while (i < t.length && depth) { if (t[i] === '{') depth++; else if (t[i] === '}') depth--; i++; }
        const body = t.slice(from, i).replace(/\/\/[^\n]*/g, '');
        const bad = [[/\bGetComponent(InChildren|InParent)?\s*</, 'GetComponent'], [/\b(GameObject\.Find|FindObjectOfType|FindObjectsOfType|FindFirstObjectByType|FindGameObjectsWithTag)\b/, 'Find'], [/\bInstantiate\s*\(/, 'Instantiate'], [/\.(Where|Select|OrderBy|ToList|ToArray)\s*\(/, 'LINQ'], [/\bDebug\.Log/, 'Debug.Log']].filter(([re]) => re.test(body)).map(([, n]) => n);
        if (bad.length) hot.push(`${f}:${t.slice(0, m.index).split('\n').length} ${m[1]}() gọi ${bad.join(', ')}`);
      }
    }
    p.hit(Math.min(30, 4 * hot.length), `${hot.length} vòng lặp mỗi khung hình làm việc nặng (dễ giật): ${hot.slice(0, 6).join('; ')}`);
    const big = files.filter((f) => /\.(png|jpe?g|tga|psd)$/i.test(f) && !/\/Editor\//.test(f)).filter((f) => { const m = readText(join(root, `${f}.meta`)); return m && /enableMipMap: 0/.test(m) === false && /textureCompression: 0/.test(m); });
    p.hit(Math.min(15, 2 * big.length), `${big.length} ảnh tắt nén (tốn bộ nhớ): ${big.slice(0, 5).join('; ')}`);
    const wav = files.filter((f) => /\.wav$/i.test(f)).filter((f) => /loadType: 0/.test(readText(join(root, `${f}.meta`))) && statSync(join(root, f)).size > 1_000_000);
    p.hit(Math.min(10, 2 * wav.length), `${wav.length} file âm thanh > 1 MB giải nén hết vào bộ nhớ: ${wav.slice(0, 5).join('; ')}`);
  }
  if (types.includes('android')) {
    const g = files.filter((f) => /build\.gradle(\.kts)?$/.test(f)).map((f) => readText(join(root, f))).join('\n');
    if (/com\.android\.application/.test(g)) {
      if (!/(isMinifyEnabled\s*=\s*true|minifyEnabled\s*(=\s*)?true)/.test(g)) p.hit(10, 'Bản phát hành chưa bật thu gọn mã (minifyEnabled)');
      if (!/(isShrinkResources\s*=\s*true|shrinkResources\s*(=\s*)?true)/.test(g)) p.hit(5, 'Bản phát hành chưa bật bỏ tài nguyên thừa (shrinkResources)');
    }
    if (files.some((f) => /AndroidManifest\.xml$/.test(f) && /usesCleartextTraffic="true"/.test(readText(join(root, f))))) p.hit(10, 'Cho phép gửi dữ liệu không mã hoá (usesCleartextTraffic)');
  }
  return { ...p.done(), native, unmeasured };
}

export function auditSource(root, types, opts = {}) {
  const files = projectFiles(root);
  const code = files.filter((f) => CODE.test(f) && !MINIFIED.test(f));
  const prod = code.filter((f) => !TESTISH.test(f));
  const size = { file: prod.length, dong: prod.reduce((a, f) => a + readText(join(root, f)).split('\n').length, 0), fileKiemThu: code.length - prod.length };
  const tt = testsAndTypes(root, opts);
  const bug = penalty();
  if (tt.tests?.exists === false) bug.hit(10, 'Dự án chưa có kiểm thử tự động nào');
  if (tt.tests?.exists && !tt.tests.ok) bug.hit(30, `Kiểm thử của dự án bị hỏng: ${tt.tests.tail.split('\n').slice(-3).join(' / ')}`);
  if (tt.types) bug.hit(Math.min(20, 2 * tt.types.errors), `${tt.types.errors} lỗi kiểu (${tt.types.command})`);
  return {
    size, ...tt,
    bug: tt.tests || tt.types ? bug.done() : null,
    dead: deadCode(root, files),
    security: staticSecurity(root, files),
    native: nativeStatic(root, files, types),
  };
}
