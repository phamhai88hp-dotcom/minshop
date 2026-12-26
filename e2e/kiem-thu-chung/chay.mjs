#!/usr/bin/env node
/**
 * BỘ KIỂM THỬ CHUNG: tự nhận loại dự án, tự chấm 0–100, báo cáo tiếng Việt.
 *
 *   node chay.mjs --project <thư mục dự án> [--url <web đang chạy>] --out <thư mục báo cáo>
 *        [--write]            cho chạy việc có ghi dữ liệu (chỉ trên bản thử)
 *        [--only a,b]         dienThoai,thamMy,mayTinh,viec,tocDo,game,baoMat,bug,codeThua,app
 *        [--compare f.json]   so với ket-qua.json của lần trước
 *        [--min 90]           thoát lỗi nếu có phần dưới mức này (dùng để chặn trong GitHub)
 *        [--max-pages 12] [--skip-tests] [--game-seconds 20] [--config f.json]
 *
 * Khai báo riêng của dự án (không bắt buộc): kiem-thu.json ở gốc dự án, xem README.md.
 * Tên/mật khẩu tài khoản thử chỉ đọc từ KIEMTHU_USER, KIEMTHU_PASSWORD.
 * Phần nào không đo được thì ghi "chưa đo", không tính là đạt.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { arg, flag, readJson } from './lib.mjs';
import { detect } from './nhan-dien.mjs';
import { auditSource } from './ma-nguon.mjs';
import { auditWeb } from './web.mjs';
import { auditGame } from './game.mjs';

const project = arg('project') && resolve(arg('project')), url = arg('url'), out = resolve(arg('out', '/tmp/kiem-thu'));
if (!project && !url) { console.error('Cần --project <thư mục> và/hoặc --url <địa chỉ web>'); process.exit(2); }
mkdirSync(out, { recursive: true });
const cfgPath = arg('config') ?? (project && join(project, 'kiem-thu.json'));
const cfg = (cfgPath && readJson(cfgPath)) || {};
const NAMES = {
  dienThoai: 'Điện thoại', thamMy: 'Thẩm mỹ', mayTinh: 'Máy tính', viec: 'Việc thật', tocDo: 'Tốc độ',
  game: 'Độ mượt của game', baoMat: 'Bảo mật', bug: 'Bug', codeThua: 'Code thừa', app: 'Mã app/game (soi tĩnh)',
};
const only = new Set((arg('only') ?? Object.keys(NAMES).join(',')).split(','));
for (const k of only) if (!NAMES[k]) { console.error(`Không có phần "${k}". Có: ${Object.keys(NAMES).join(', ')}`); process.exit(2); }
const compareTo = arg('compare') ? readJson(arg('compare')) : null;
if (arg('compare') && !compareTo) console.error(`Không đọc được ${arg('compare')}, bỏ qua phần so sánh`);

const unmeasured = [], failed = [];
const kind = project ? detect(project) : { types: ['web'], why: [], gameLibs: [] };
console.log(`Loại dự án: ${kind.types.join(', ') || 'không rõ'}`);

const wantsSource = ['baoMat', 'bug', 'codeThua', 'app'].some((k) => only.has(k));
const source = project && wantsSource ? auditSource(project, kind.types, { skipTests: flag('skip-tests') || !only.has('bug') }) : null;
if (source) {
  if (only.has('bug')) unmeasured.push(...source.unmeasured);
  if (only.has('codeThua')) unmeasured.push(...source.dead.unmeasured);
  if (only.has('baoMat')) unmeasured.push(...source.security.unmeasured);
  if (only.has('app') && source.native) unmeasured.push(...source.native.unmeasured);
} else if (!project) unmeasured.push('Code thừa, kiểm thử của dự án, khoá lộ trong mã: không có mã nguồn');

let web = null, game = null;
const webSuites = ['dienThoai', 'thamMy', 'mayTinh', 'viec', 'tocDo', 'baoMat', 'bug'].filter((k) => only.has(k));
if (url && webSuites.length) {
  const suites = new Set(webSuites);
  if (suites.has('thamMy')) { suites.add('dienThoai'); suites.add('mayTinh'); }
  try {
    web = await auditWeb({ base: url, out, cfg, write: flag('write'), max: Number(arg('max-pages', 12)), suites });
    unmeasured.push(...web.unmeasured);
  } catch (e) { failed.push(`Phần web không chạy được: ${String(e.message ?? e).split('\n')[0]}`); }
} else if (!url && (kind.types.includes('web') || kind.types.includes('web-game'))) unmeasured.push('Giao diện, tốc độ, việc thật, game: chưa có --url của web đang chạy');
if (url && only.has('game') && (kind.types.includes('web-game') || cfg.game)) {
  try {
    game = await auditGame({ url, out, cfg: cfg.game ?? {}, seconds: Number(arg('game-seconds', 20)) });
    unmeasured.push(...game.unmeasured);
  } catch (e) { failed.push(`Phần game không chạy được: ${String(e.message ?? e).split('\n')[0]}`); }
}

/** Gộp hai nửa (mã nguồn + web đang chạy) của cùng một phần: cộng dồn điểm trừ. */
const merge = (a, b) => (!a && !b ? null : { score: Math.max(0, 100 - (100 - (a?.score ?? 100)) - (100 - (b?.score ?? 100))), issues: [...(a?.issues ?? []), ...(b?.issues ?? [])] });
const common = (rows, pick) => {
  const by = new Map();
  for (const r of rows) for (const i of pick(r) ?? []) {
    // Bỏ con số ở đầu ("12 nút/link…") để cùng một lỗi gộp vào một dòng.
    const k = i.split(':')[0].replace(/\d+([.,]\d+)?/g, 'N'); const x = by.get(k) ?? { n: new Set(), sample: i }; x.n.add(r.path); by.set(k, x);
  }
  return [...by.values()].sort((a, b) => b.n.size - a.n.size).map((x) => `${x.sample.slice(0, 220)} (${x.n.size} trang)`);
};
const parts = {
  dienThoai: web && { score: web.diem.dienThoai, issues: common(web.dienThoai, (r) => r.issues) },
  thamMy: web && { score: web.diem.thamMy, issues: common([...web.dienThoai, ...web.mayTinh], (r) => r.dep?.issues) },
  mayTinh: web && { score: web.diem.mayTinh, issues: common(web.mayTinh, (r) => r.issues) },
  viec: web && { score: web.diem.viec, issues: web.viec.filter((t) => t.issues.length).map((t) => `${t.title}: ${t.issues.join('; ')}`) },
  tocDo: web && { score: web.diem.tocDo, issues: web.tocDo.flatMap((r) => r.issues.map((i) => `${r.path}: ${i}`)) },
  game: game && { score: game.score, issues: game.issues },
  baoMat: merge(source?.security, web?.baoMat),
  bug: merge(source?.bug, web?.bug),
  codeThua: source && { score: source.dead.score, issues: source.dead.issues },
  app: source?.native && { score: source.native.score, issues: source.native.issues },
};
const suites = Object.keys(NAMES).filter((k) => only.has(k) && parts[k] && parts[k].score != null)
  .map((k) => ({ key: k, name: NAMES[k], ...parts[k], before: compareTo?.suites?.find((s) => s.key === k)?.score ?? null }));
const overall = suites.length ? Math.floor(suites.reduce((a, s) => a + s.score, 0) / suites.length) : null;
const notes = [...(source?.security.notes ?? []), ...(web?.baoMat?.notes ?? []), ...(source?.dead.notes ?? [])];

const cell = (s) => String(s).replaceAll('|', '\\|').replaceAll('\n', ' ');
const L = [
  `# Kết quả kiểm thử`, ``,
  `${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC · loại dự án: ${kind.types.join(', ') || 'không rõ'}${url ? ` · ${url}` : ''}`, ``,
  `**Điểm chung ${overall ?? '—'}/100**, tính trên ${suites.length} phần đo được.`, ``,
  ...(failed.length ? [...failed.map((f) => `**HỎNG: ${f}** Điểm chung ở trên không dùng được cho tới khi chạy lại được phần này.`), ''] : []),
  `| Phần | Điểm | Lần trước | Lỗi chính |`, `|---|---:|---:|---|`,
  ...suites.map((s) => `| ${s.name} | **${s.score}** | ${s.before ?? '—'} | ${s.issues.slice(0, 5).map(cell).join('<br>') || 'Không thấy lỗi'} |`), ``,
  `## Chưa đo được`, ...([...new Set(unmeasured)].map((u) => `- ${u}`)), ``,
  ...(notes.length ? ['## Cần để ý', ...[...new Set(notes)].map((n) => `- ${n}`), ''] : []),
];
if (source) {
  const d = source.dead;
  const sec = (title, xs) => (xs?.length ? [`### ${title} (${xs.length})`, ...xs.slice(0, 80).map((x) => `- ${x}`), ''] : []);
  L.push(`## Code thừa: danh sách`, `Mã hiện có ${source.size.dong} dòng trong ${source.size.file} file.`, '',
    ...sec('File không còn chỗ nào nhắc tới', d.chacChan.map((x) => `${x.file} (${x.dong} dòng)`)),
    ...sec('Hàm/kiểu không ai gọi', d.exportThua), ...sec('Thư viện không dùng', d.thuVienThua),
    ...sec('Ảnh/âm thanh không dùng', d.taiNguyenThua.map((x) => `${x.file} (${x.kb} KB)`)),
    ...sec('Nghi ngờ, KHÔNG xoá nếu chưa mở ra xem', d.nghiNgo.map((x) => `${x.file}${x.conNhacO ? ` (còn được nhắc ở ${x.conNhacO})` : ''}`)),
    ...sec('File nặng nên nén', d.taiNguyenNang.map((x) => `${x.file} (${x.kb} KB)`)), ...sec('Đoạn chép lại dài nhất', d.trungLap?.choLap));
}
if (web?.tocDo.length) L.push('## Tốc độ (điện thoại tầm trung, 4G chậm, trung vị 3 lần)', '| Trang | Điểm | Hiện nội dung | Đơ khi tải | Nhảy chỗ | JS | Ảnh |', '|---|---:|---:|---:|---:|---:|---:|',
  ...web.tocDo.map((r) => (r.error ? `| ${r.path} | 0 | ${cell(r.error)} | | | | |` : `| ${r.path} | ${r.score} | ${r.lcp ? `${(r.lcp / 1000).toFixed(1)} s` : 'không đo được'} | ${(r.tbt / 1000).toFixed(1)} s | ${r.cls.toFixed(2)} | ${r.kb.js} KB | ${r.kb.img} KB |`)), '');
if (game) L.push('## Game', `Tính toán mỗi khung: ${game.cpuP50.toFixed(1)} ms thường, ${game.cpuP95.toFixed(1)} ms lúc nặng · bộ nhớ ${game.boNhoMB.toFixed(1)} MB (tăng ${game.tangMB.toFixed(1)}) · ${game.lenhVe} lệnh vẽ/khung · tải ${game.taiMB.toFixed(1)} MB · đồ hoạ: ${game.gpu}`, '');
if (web) L.push('## Từng trang', '| Điểm | Thẩm mỹ | Máy | Trang | Lỗi |', '|---:|---:|---|---|---|',
  ...[...web.dienThoai, ...web.mayTinh].sort((a, b) => a.score - b.score).map((r) => `| ${r.score} | ${r.dep?.score ?? '—'} | ${r.device} | ${cell(r.path)} | ${[...r.issues, ...(r.dep?.issues ?? [])].map(cell).join('<br>') || 'Không thấy lỗi'} |`));
writeFileSync(join(out, 'bao-cao.md'), `${L.join('\n')}\n`);
writeFileSync(join(out, 'ket-qua.json'), JSON.stringify({ at: new Date().toISOString(), url, kind, overall, suites, failed, unmeasured: [...new Set(unmeasured)], notes, source, web, game }, null, 2));

for (const s of suites) console.log(`${String(s.score).padStart(3)}${s.before != null ? ` (trước ${s.before})` : ''}  ${s.name}${s.issues.length ? ` — ${s.issues[0].slice(0, 140)}` : ''}`);
console.log(`\nĐiểm chung ${overall ?? '—'}/100 trên ${suites.length} phần. Chưa đo: ${new Set(unmeasured).size} mục.\nBáo cáo: ${join(out, 'bao-cao.md')}`);
for (const f of failed) console.error(`HỎNG: ${f}`);
if (failed.length) process.exitCode = 1;
const min = Number(arg('min', 0));
if (min && (!suites.length || suites.some((s) => s.score < min))) { console.error(`Có phần dưới ${min} điểm`); process.exitCode = 1; }
