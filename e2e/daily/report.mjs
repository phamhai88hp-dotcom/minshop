// Turns daily-out/findings.jsonl into a short Vietnamese report (Markdown) for
// the GitHub job page and the "có lỗi" issue. Usage: node daily/report.mjs > report.md
// Env: SHOTS_URL (where the screenshots were published), RUN_URL, BASE_URL.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const OUT = new URL('../daily-out/', import.meta.url).pathname;
const file = OUT + 'findings.jsonl';
const rows = existsSync(file)
  ? readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))
  : [];

// Keep only each test's last attempt, so a problem that a retry did not see is dropped.
const last = new Map();
for (const r of rows) {
  const key = (r.test ?? '') + '|' + (r.phone ?? '');
  last.set(key, Math.max(last.get(key) ?? 0, r.retry ?? 0));
}
const kept = rows.filter((r) => (r.retry ?? 0) === last.get((r.test ?? '') + '|' + (r.phone ?? '')));

// The same problem seen on both phones is listed once, naming both.
const merged = new Map();
for (const r of kept) {
  const key = r.area + '|' + (r.url ?? '') + '|' + r.message;
  const m = merged.get(key) ?? { ...r, phones: new Set(), shots: [] };
  if (r.phone) m.phones.add(r.phone);
  if (r.shot && !m.shots.includes(r.shot)) m.shots.push(r.shot);
  merged.set(key, m);
}
const items = [...merged.values()];
const problems = items.filter((i) => i.level === 'problem');
const notices = items.filter((i) => i.level === 'notice');

const date = new Intl.DateTimeFormat('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', dateStyle: 'full', timeStyle: 'short' }).format(new Date());
const line = (i) => {
  const where = i.url ? ` — \`${i.url}\`` : '';
  const phones = i.phones.size ? ` _(${[...i.phones].join(', ')})_` : '';
  return `- **${i.area}**${where}: ${i.message}${phones}`;
};
const out = [];
out.push(`Lượt kiểm tra **${date}** trên ${process.env.BASE_URL ?? 'web thật'} (iPhone 13 và Pixel 7).`, '');
if (!items.length) out.push('✅ Không phát hiện lỗi nào.');
if (problems.length) out.push(`### ❌ Cần sửa (${problems.length})`, '', ...problems.map(line), '');
if (notices.length) out.push(`### ⚠️ Cần biết (${notices.length})`, '', ...notices.map(line), '');
const shots = [...new Set(items.flatMap((i) => i.shots))];
if (shots.length && process.env.SHOTS_URL) {
  out.push('### Ảnh chụp lúc lỗi (trang công khai)', '');
  for (const s of shots.slice(0, 12)) out.push(`<img src="${process.env.SHOTS_URL}/${s}" width="280" alt="${s}"> `);
  out.push('');
}
if (process.env.RUN_URL) out.push(`[Xem lần chạy chi tiết](${process.env.RUN_URL})`);
out.push('', '_Bot chỉ đọc, không sửa dữ liệu. Không chụp màn hình Admin, đơn hàng hay khách hàng._');
process.stdout.write(out.join('\n') + '\n');

// Same problems as yesterday → same fingerprint → the workflow stays silent.
mkdirSync(OUT, { recursive: true });
const fp = createHash('sha256').update(items.map((i) => i.level + i.area + (i.url ?? '') + i.message).sort().join('\n')).digest('hex').slice(0, 16);
writeFileSync(OUT + 'fingerprint.txt', items.length ? fp : '');
writeFileSync(OUT + 'counts.txt', `${problems.length} ${notices.length}\n`);
