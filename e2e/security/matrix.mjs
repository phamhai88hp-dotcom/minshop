// Round 1/2: permission matrix. Every Admin page/API × GET/POST × every role.
// Expected answer comes from src/features/auth/permissions.ts; a POST is only sent
// where the role must be refused (refused before the handler runs → no writes).
import { readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { ROOT, STAFF, STAFF_PW, OWNER_PW, login, rec, req, randomIp } from './lib.mjs';
const { allowed, parsePermissions, routeNeed } = await import(join(ROOT, 'src/features/auth/permissions.ts'));

const walk = (d) => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
const pagesDir = join(ROOT, 'src/pages');
const paths = [...walk(join(pagesDir, 'admin')), ...walk(join(pagesDir, 'api/admin'))]
  .map((f) => '/' + relative(pagesDir, f).replace(/\.(astro|ts)$/, '').replace(/\/index$/, '')
    .replace(/\[\.\.\.\w+\]/g, 'x').replace(/\[action\]/g, 'health').replace(/\[id\]/g, '1'))
  .filter((p) => !p.endsWith('/logout') && !p.endsWith('/login'))
  .sort();

export async function runMatrix() {
  let bad = 0, total = 0;
  const wrong = [];
  async function check(who, cookie, perms, owner = false) {
    const user = { id: 1, username: who, name: who, owner, permissions: parsePermissions(perms) };
    for (const p of paths) for (const m of ['GET', 'POST']) {
      const ok = cookie ? allowed(user, routeNeed(p, m)) : false;
      if (ok && m === 'POST') continue;
      const r = await req(p, { method: m, cookie, ...(m === 'POST' ? { form: { x: '1' } } : {}) });
      const denied = r.status === 403 || r.status === 401 || (r.status === 303 && r.location.includes('/login'));
      total++;
      if (ok === denied) { bad++; wrong.push(`${who} ${m} ${p} → ${r.status}`); }
    }
  }
  await check('khách', null, '');
  for (const [u, perms] of Object.entries(STAFF)) await check(u, (await login(u, STAFF_PW, randomIp())).cookie, perms);
  await check('chủ', (await login('admin', OWNER_PW, randomIp())).cookie, '', true);
  rec('quyền', `Ma trận quyền ${paths.length} trang/API × 2 cách gọi × 11 vai`, bad === 0, `${total - bad}/${total} ô đúng${wrong.length ? '; sai: ' + wrong.slice(0, 5).join(', ') : ''}`);
}
