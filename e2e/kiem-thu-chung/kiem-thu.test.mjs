// node --test kiem-thu.test.mjs
// Kiểm chính bộ kiểm thử: dựng dự án mẫu có lỗi cài sẵn (phải bắt được) và dự án
// mẫu tốt (không được báo nhầm). Dự án mẫu nằm trong thư mục tạm, tự xoá.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { execFile, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, extname, join } from 'node:path';
import { promisify } from 'node:util';
import { TOOL_DIR } from './lib.mjs';
import { detect } from './nhan-dien.mjs';

const exec = promisify(execFile);
const root = mkdtempSync(join(tmpdir(), 'kiem-thu-mau-'));
const put = (dir, files) => {
  for (const [f, text] of Object.entries(files)) { mkdirSync(dirname(join(root, dir, f)), { recursive: true }); writeFileSync(join(root, dir, f), text); }
  execFileSync('git', ['init', '-q', join(root, dir)]); execFileSync('git', ['-C', join(root, dir), 'add', '-A']);
};
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const page = (body, head = '') => `<!doctype html><html lang="vi"><head><meta charset="utf-8"><title>Cửa hàng mẫu</title><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="description" content="Mẫu"><meta property="og:image" content="/anh.png">
<style>body{font:16px/1.5 sans-serif;margin:16px;color:#222;background:#fff}a,button,input{display:inline-block;font-size:16px;min-height:44px;min-width:44px;line-height:44px;box-sizing:border-box}</style>${head}</head><body>${body}</body></html>`;
// Ghép lúc chạy để trình quét khoá không báo chính file này.
const fakeJwt = ['eyJhbGciOiJIUzI1NiJ9', Buffer.from(JSON.stringify({ iss: 'supabase', role: 'service_role' })).toString('base64url'), 'c2lnbmF0dXJlLW1hdQ'].join('.');

put('tot', {
  'package.json': JSON.stringify({ name: 'tot', type: 'module', main: 'src/main.js', scripts: { test: 'node --test src/main.check.js' } }),
  'package-lock.json': JSON.stringify({ name: 'tot', lockfileVersion: 3, requires: true, packages: { '': { name: 'tot' } } }),
  'src/main.js': "import { gia } from './gia.js';\ndocument.querySelector('#gui')?.addEventListener('click', () => { document.querySelector('#kq').textContent = `Đã gửi ${gia(2)}`; });\n",
  'src/gia.js': 'export const gia = (n) => n * 1000;\n',
  'src/main.check.js': "import { test } from 'node:test'; import a from 'node:assert'; import { gia } from './gia.js'; test('gia', () => a.equal(gia(2), 2000));\n",
  'index.html': page('<main><h1>Trang chủ</h1><p><a href="/lien-he.html">Liên hệ</a></p><label for="ten">Tên</label> <input id="ten"> <button id="gui">Gửi</button><p id="kq"></p></main><script type="module" src="/src/main.js"></script>'),
  'lien-he.html': page('<main><h1>Liên hệ</h1><p><a href="/">Về đầu</a></p><img src="/anh.png" alt="Bình" width="40" height="40"></main>'),
  'anh.png': PNG,
  'kiem-thu.json': JSON.stringify({ viec: [
    { ten: 'Gửi tên', chamToiDa: 1, manToiDa: 1, giayToiDa: 5, buoc: [{ mo: '/' }, { nhap: ['Tên', 'An'] }, { bam: 'Gửi' }, { thay: 'Đã gửi 2000' }] },
    { ten: 'Xoá đồ', ghi: true, buoc: [{ mo: '/' }, { bam: 'Gửi' }] },
  ] }),
});
put('loi', {
  'package.json': JSON.stringify({ name: 'loi', type: 'module', main: 'src/main.js', dependencies: { 'thu-vien-bo-quen': '1.0.0' } }),
  'src/main.js': `import { gia } from './gia.js';\nconst khoa = '${fakeJwt}';\nconsole.log(gia(1), khoa.length, import('./' + 'theo_ten' + '.js').catch(() => 0));\nthrow new Error('hong-roi');\n`,
  'src/gia.js': 'export const gia = (n) => n;\nexport const khongAiGoi = (n) => n * 3;\n',
  'src/bo_quen.js': 'export const x = 1;\n',
  'src/theo_ten.js': 'export default 1;\n',
  'index.html': page('<main><h1>Trang chủ</h1><h1>Hai</h1><div style="width:900px">rộng</div><button style="min-height:0;height:20px;min-width:0;width:20px;line-height:20px">x</button><input style="font-size:12px"><a href="/khong-co.html">Mất</a> <a href="/quan-tri.html">Quản trị</a> <span>Save your changes</span></main><script type="module" src="/src/main.js"></script>'),
  'quan-tri.html': page('<main><h1>Quản trị</h1></main>'),
  'img/khong_dung.png': PNG,
  'kiem-thu.json': JSON.stringify({ canDangNhap: ['/quan-tri.html'], viec: [{ ten: 'Mua hàng', buoc: [{ mo: '/' }, { bam: 'Quản trị' }, { thay: 'Đã mua' }] }] }),
});
const gamePage = (heavy) => page(`<h1>Trò chơi</h1><canvas width="300" height="300"></canvas><script>const c=document.querySelector('canvas').getContext('2d');let x=0;const giu=[];function ve(){c.fillStyle='#fff';c.fillRect(0,0,300,300);c.fillStyle='#a40';c.fillRect(x++%300,100,20,20);${heavy ? 'const t=performance.now();while(performance.now()-t<25);giu.push(Array.from({length:6000},(_,i)=>({i})));' : ''}requestAnimationFrame(ve)}requestAnimationFrame(ve)</script>`);
put('game-tot', { 'index.html': gamePage(false) });
put('game-loi', { 'index.html': gamePage(true) });
put('unity', {
  'ProjectSettings/ProjectVersion.txt': 'm_EditorVersion: 6000.0.1f1\n',
  'Assets/Nguoi.cs': 'class Nguoi : MonoBehaviour {\n  void Start() { GetComponent<Rigidbody>(); }\n  void Update() { if (true) { GameObject.Find("Ke"); } }\n}\n',
  'Assets/dung.png': PNG, 'Assets/dung.png.meta': 'guid: aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\n',
  'Assets/thua.png': PNG, 'Assets/thua.png.meta': 'guid: bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb\n',
  'Assets/Resources/nap.png': PNG, 'Assets/Resources/nap.png.meta': 'guid: cccccccccccccccccccccccccccccccc\n',
  'Assets/Man1.unity': 'm_Sprite: {fileID: 1, guid: aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa, type: 3}\n',
});
put('android', {
  'app/build.gradle.kts': 'plugins { id("com.android.application") }\nandroid { buildTypes { release { isMinifyEnabled = false } } }\n',
  'app/src/main/AndroidManifest.xml': '<manifest><application android:icon="@mipmap/ic_launcher" android:usesCleartextTraffic="true"/></manifest>\n',
  'app/src/main/java/Man.kt': 'class Man { val a = R.drawable.co_dung }\n',
  'app/src/main/res/drawable/co_dung.png': PNG, 'app/src/main/res/drawable-hdpi/bo_khong.png': PNG,
});

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.png': 'image/png', '.json': 'application/json' };
const servers = [];
const serve = (dir) => new Promise((ok) => {
  const s = createServer((q, r) => {
    const p = join(root, dir, q.url === '/' ? 'index.html' : decodeURIComponent(q.url.split('?')[0]));
    if (!existsSync(p) || !extname(p)) { r.writeHead(404).end('khong co'); return; }
    r.writeHead(200, { 'content-type': TYPES[extname(p)] ?? 'text/plain' }).end(readFileSync(p));
  }).listen(0, '127.0.0.1', () => { servers.push(s); ok(`http://127.0.0.1:${s.address().port}`); });
});
const check = async (dir, withUrl, ...extra) => {
  const out = join(root, `kq-${dir}`);
  const args = [join(TOOL_DIR, 'chay.mjs'), '--project', join(root, dir), '--out', out, ...(withUrl ? ['--url', await serve(dir)] : []), ...extra];
  const r = await exec(process.execPath, args, { maxBuffer: 1 << 26 }).catch((e) => e);
  const j = JSON.parse(readFileSync(join(out, 'ket-qua.json'), 'utf8'));
  return { ...j, code: r.code ?? 0, by: Object.fromEntries(j.suites.map((s) => [s.key, s])), md: readFileSync(join(out, 'bao-cao.md'), 'utf8') };
};
let tot, loi, gameTot, gameLoi, unity, android;
before(async () => {
  [tot, loi, unity, android] = await Promise.all([check('tot', true, '--min', '90'), check('loi', true, '--min', '90'), check('unity', false), check('android', false)]);
  // Đo tốc độ khung hình phải chạy một mình.
  gameTot = await check('game-tot', true, '--only', 'game', '--game-seconds', '6');
  gameLoi = await check('game-loi', true, '--only', 'game', '--game-seconds', '6');
}, { timeout: 300_000 });
after(() => { servers.forEach((s) => s.close()); rmSync(root, { recursive: true, force: true }); });
const has = (suite, re) => assert.ok(suite.issues.some((i) => re.test(i)), `thiếu ${re} trong: ${suite.issues.join(' | ')}`);

test('dự án tốt: mọi phần từ 90 điểm, --min cho qua', () => {
  for (const s of tot.suites) assert.ok(s.score >= 90, `${s.name} ${s.score}: ${s.issues.join(' | ')}`);
  assert.equal(tot.code, 0);
});
test('dự án lỗi: --min chặn lại', () => assert.equal(loi.code, 1));
test('điện thoại: tràn ngang, nút nhỏ, ô nhập nhỏ, chữ tiếng Anh', () => {
  for (const re of [/Tràn ngang/, /nhỏ hơn 40px/, /nhỏ hơn 16px/, /Save your changes/, /h1/]) assert.match(loi.md, re);
  assert.ok(loi.by.dienThoai.score < 80);
});
test('bug: link hỏng và lỗi JS', () => { has(loi.by.bug, /Link hỏng: \/khong-co\.html/); has(loi.by.bug, /hong-roi/); });
test('bảo mật: khoá toàn quyền trong JS, trang quản trị mở cho khách; không in giá trị khoá', () => {
  has(loi.by.baoMat, /Ai mở web cũng lấy được khoá/); has(loi.by.baoMat, /CHƯA đăng nhập: \/quan-tri\.html/);
  assert.ok(!JSON.stringify(loi).includes(fakeJwt));
});
test('code thừa: đúng file, hàm, thư viện, ảnh; file nạp theo tên chỉ là nghi ngờ', () => {
  const d = loi.source.dead;
  assert.deepEqual(d.chacChan.map((x) => x.file), ['src/bo_quen.js']);
  assert.ok(d.nghiNgo.some((x) => x.file === 'src/theo_ten.js'));
  assert.ok(d.exportThua.some((x) => x.includes('khongAiGoi')));
  assert.deepEqual(d.thuVienThua, ['thu-vien-bo-quen']);
  assert.deepEqual(d.taiNguyenThua.map((x) => x.file), ['img/khong_dung.png']);
});
test('việc thật: xong thì có điểm, không xong là 0, việc ghi dữ liệu bị bỏ qua', () => {
  assert.equal(tot.web.viec[0].ok, true); assert.match(tot.web.viec[1].skipped, /--write/);
  assert.equal(loi.by.viec.score, 0);
});
test('phần không đo được phải ghi ra, không tính là đạt', () => {
  assert.ok(tot.unmeasured.some((u) => /Header bảo vệ/.test(u)));
  assert.ok(unity.unmeasured.some((u) => /máy thật/.test(u)));
  assert.ok(!unity.by.dienThoai);
});
test('game: bản nhẹ đạt, bản nặng bị trừ vì tính toán lâu và rò bộ nhớ', () => {
  assert.ok(gameTot.by.game.score >= 90, gameTot.by.game.issues.join(' | '));
  has(gameLoi.by.game, /Tính toán mỗi khung hình/); has(gameLoi.by.game, /Bộ nhớ tăng/);
});
test('Unity: nhận đúng loại, bắt Find trong Update, chỉ báo ảnh không ai dùng', () => {
  assert.deepEqual(detect(join(root, 'unity')).types, ['unity']);
  has(unity.by.app, /Nguoi\.cs:3 Update\(\) gọi Find/);
  assert.deepEqual(unity.source.dead.taiNguyenThua.map((x) => x.file), ['Assets/thua.png']);
});
test('Android: chưa thu gọn bản phát hành, gửi dữ liệu không mã hoá, ảnh res không dùng', () => {
  assert.deepEqual(android.kind.types, ['android']);
  has(android.by.app, /minifyEnabled/); has(android.by.app, /không mã hoá/);
  assert.deepEqual(android.source.dead.taiNguyenThua.map((x) => x.file), ['app/src/main/res/drawable-hdpi/bo_khong.png']);
});
