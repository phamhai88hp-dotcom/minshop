// Fresh local store: owner password via the setup wizard, 9 staff accounts, web chat on.
import { B, OWNER_PW, STAFF, STAFF_PW, d1, login, req } from './lib.mjs';
const s = await req('/admin/setup', { method: 'POST', form: { store_name: 'Kiểm thử bảo mật', time_zone: 'Asia/Ho_Chi_Minh', admin_password: OWNER_PW } });
if (s.status !== 303) throw new Error('setup failed ' + s.status);
const owner = (await login('admin', OWNER_PW, '10.250.0.1')).cookie;
for (const [u, perms] of Object.entries(STAFF)) {
  const form = new URLSearchParams({ _action: 'create', username: u, password: STAFF_PW, display_name: u });
  for (const p of perms.split(',').filter(Boolean)) form.append('perm', p);
  const r = await fetch(B + '/admin/users', { method: 'POST', headers: { origin: B, cookie: owner, 'content-type': 'application/x-www-form-urlencoded' }, body: form });
  if (r.status !== 200) throw new Error('create staff failed ' + u);
}
d1("INSERT OR REPLACE INTO settings(key,value) VALUES('nt_chat_on','1')");
console.log('Đã tạo chủ + ' + Object.keys(STAFF).length + ' nhân viên thử');
