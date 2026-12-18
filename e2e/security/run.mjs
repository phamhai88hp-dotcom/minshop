// Isolated security suite (rounds 1–3 of Hải's checklist), run on every PR by
// .github/workflows/bao-mat.yml against a local `wrangler dev` + local D1.
//   node --experimental-strip-types e2e/security/run.mjs [--out DIR]
// Writes DIR/bao-mat.json + DIR/bao-mat.md; exits 1 if any check fails.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { results } from './lib.mjs';
import { runMatrix } from './matrix.mjs';
import { runAttacks } from './attack.mjs';
import { runXssBrowser } from './xss.mjs';
import { runUploads } from './upload.mjs';
import { runCost } from './cost.mjs';

const i = process.argv.indexOf('--out');
const OUT = i > 0 ? process.argv[i + 1] : '/tmp/bao-mat';
mkdirSync(OUT, { recursive: true });
await import('./setup.mjs');
await runMatrix();
await runUploads(); // before the wrong-password rounds, which lock the owner login
await runCost();
await runAttacks(); // ends with the wrong-password rounds (locks the test login for a while)
await runXssBrowser();
const failed = results.filter((r) => !r.pass);
const score = Math.round((100 * (results.length - failed.length)) / results.length);
const md = [
  `## Bộ 6b – Tấn công giả lập trên bản cách ly: **${results.length - failed.length}/${results.length} đạt** (${score}/100)`,
  '',
  '| Nhóm | Kiểm tra | Kết quả |',
  '|---|---|---|',
  ...results.map((r) => `| ${r.group} | ${r.name} | ${r.pass ? '✅' : '❌'} ${r.detail.replace(/\|/g, '/')} |`),
].join('\n');
writeFileSync(join(OUT, 'bao-mat.json'), JSON.stringify({ score, results }, null, 1));
writeFileSync(join(OUT, 'bao-mat.md'), md + '\n');
console.log('\n' + md);
process.exit(failed.length ? 1 : 0);
