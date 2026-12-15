// Shared helpers for the isolated security suite (e2e/security). Runs ONLY against
// a local `wrangler dev` with its own local D1 — never against the real site.
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const B = process.env.SEC_BASE ?? 'http://localhost:8787';
if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(B)) {
  console.error('Bộ tấn công giả lập chỉ chạy trên máy cục bộ (localhost), không chạy trên web thật.');
  process.exit(2);
}
// Throwaway passwords, new every run (the local store is deleted afterwards).
const randomPw = () => 'Kt-' + crypto.randomUUID();
export const STAFF_PW = randomPw();
export const OWNER_PW = randomPw();
export const TAKEOVER_PW = randomPw();
/** Test staff: one per permission area, plus products+cost and none. */
export const STAFF = { sp: 'products', kho: 'inventory', don: 'orders', nd: 'content', cd: 'settings', nv: 'users', anh: 'media', gv: 'products,cost', none: '' };

export const results = [];
export function rec(group, name, pass, detail = '') {
  results.push({ group, name, pass, detail });
  console.log(`${pass ? 'ĐẠT ' : 'LỖI '} [${group}] ${name}${detail ? ' — ' + detail : ''}`);
}
export async function req(path, { method = 'GET', cookie, origin = B, form, json, headers = {}, raw } = {}) {
  const h = { ...headers };
  if (origin) h.origin = origin;
  if (cookie) h.cookie = cookie;
  let body;
  if (form) { body = new URLSearchParams(form); h['content-type'] = 'application/x-www-form-urlencoded'; }
  if (json) { body = JSON.stringify(json); h['content-type'] = 'application/json'; }
  if (raw !== undefined) body = raw;
  const r = await fetch(B + path, { method, headers: h, body, redirect: 'manual' });
  const text = await r.text();
  return { status: r.status, text, headers: r.headers, location: r.headers.get('location') ?? '', setCookie: r.headers.getSetCookie() };
}
export async function login(u, pw, ip) {
  const r = await req('/admin/login', { method: 'POST', form: { username: u, password: pw }, headers: ip ? { 'cf-connecting-ip': ip } : {} });
  const c = r.setCookie.find((x) => x.startsWith('admin_session='));
  return { status: r.status, cookie: c ? c.split(';')[0] : null, raw: c ?? '', text: r.text };
}
/** Read/write the LOCAL D1 of the dev server (wrangler --local). */
export function d1(sql) {
  const out = execFileSync('npx', ['--no-install', 'wrangler', 'd1', 'execute', 'DB', '-c', 'dist/server/wrangler.json', '--local', '--persist-to', process.env.SEC_STATE ?? '.wrangler/state', '--json', '--command', sql], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  return JSON.parse(out)[0].results;
}
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const randomIp = () => '10.0.' + Math.floor(Math.random() * 250) + '.' + Math.floor(Math.random() * 250);
