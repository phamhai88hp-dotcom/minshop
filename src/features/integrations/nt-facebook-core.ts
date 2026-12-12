// Facebook Page auto-post, pure parts (no env), so they can be unit tested.
// Flow: the owner pastes a short-lived USER token from Graph API Explorer plus
// the app's ID and secret. We trade it for a long-lived user token, read the
// Page token from /me/accounts (a Page token taken from a long-lived user token
// has no expiry), and keep only that Page token, encrypted, in D1.

import { formatMoney } from '../../money';

export const GRAPH = 'https://graph.facebook.com/v24.0';
type Fetcher = typeof fetch;

export class FbError extends Error {
  constructor(readonly code: string, message: string) { super(message); }
}

export interface FbPage { id: string; name: string; token: string }

async function graphJson(r: Response): Promise<Record<string, unknown>> {
  const v = (await r.json().catch(() => ({}))) as Record<string, unknown>;
  return v;
}
function graphError(v: Record<string, unknown>): { code: number; sub: number; message: string } | null {
  const e = v.error as { code?: number; error_subcode?: number; message?: string } | undefined;
  return e ? { code: e.code ?? 0, sub: e.error_subcode ?? 0, message: String(e.message ?? '').slice(0, 200) } : null;
}

export function validConnectInput(m: { appId?: string; appSecret?: string; userToken?: string; pageId?: string }) {
  const appId = (m.appId ?? '').trim(), appSecret = (m.appSecret ?? '').trim(), userToken = (m.userToken ?? '').trim(), pageId = (m.pageId ?? '').trim();
  if (!/^\d{5,25}$/.test(appId)) throw new FbError('app_id', 'App ID phải là dãy số (xem ở App settings → Basic).');
  if (!/^[a-f0-9]{32}$/i.test(appSecret)) throw new FbError('app_secret', 'App secret không đúng dạng (32 ký tự, bấm Show ở App settings → Basic để chép).');
  if (!/^[A-Za-z0-9]{40,1000}$/.test(userToken)) throw new FbError('token', 'Access token không đúng dạng: chỉ dán dãy ký tự token, không kèm khoảng trắng.');
  if (pageId && !/^\d{5,25}$/.test(pageId)) throw new FbError('page_id', 'Page ID phải là dãy số.');
  return { appId, appSecret, userToken, pageId };
}

/** Short-lived user token → non-expiring Page token for the chosen Page. */
export async function connectPage(input: { appId: string; appSecret: string; userToken: string; pageId?: string }, fetcher: Fetcher = fetch): Promise<FbPage> {
  const ex = await fetcher(GRAPH + '/oauth/access_token?' + new URLSearchParams({ grant_type: 'fb_exchange_token', client_id: input.appId, client_secret: input.appSecret, fb_exchange_token: input.userToken }));
  const exv = await graphJson(ex);
  const exErr = graphError(exv);
  if (!ex.ok || exErr || typeof exv.access_token !== 'string') {
    if (exErr?.code === 190) throw new FbError('token_expired', 'Token đã hết hạn hoặc không hợp lệ. Vào Graph API Explorer bấm Generate Access Token lại rồi dán ngay.');
    if (exErr?.code === 101 || exErr?.code === 1) throw new FbError('app_secret', 'Facebook từ chối App ID hoặc App secret. Kiểm tra lại ở App settings → Basic.');
    throw new FbError('exchange', 'Facebook không đổi được token (' + (exErr?.code ?? ex.status) + '). Kiểm tra token được tạo từ đúng app này.');
  }
  const longUser = exv.access_token;
  const acc = await fetcher(GRAPH + '/me/accounts?' + new URLSearchParams({ fields: 'id,name,access_token,tasks', limit: '100', access_token: longUser }));
  const accv = await graphJson(acc);
  if (!acc.ok || graphError(accv)) throw new FbError('accounts', 'Không đọc được danh sách Page. Khi tạo token nhớ tick quyền pages_show_list và chọn Page.');
  const pages = ((accv.data as Array<{ id?: string; name?: string; access_token?: string; tasks?: string[] }>) ?? []).filter((p) => p.id && p.access_token);
  if (!pages.length) throw new FbError('no_page', 'Token này không quản lý Page nào. Khi bấm Generate Access Token, hãy chọn Page Nguyệt Thư.');
  let page = input.pageId ? pages.find((p) => p.id === input.pageId) : pages.length === 1 ? pages[0] : undefined;
  if (!page) throw new FbError('pick_page', 'Tài khoản quản lý nhiều Page. Dán Page ID của Page cần đăng vào ô Page ID: ' + pages.map((p) => `${p.name} = ${p.id}`).join('; '));
  if (page.tasks && !page.tasks.includes('CREATE_CONTENT')) throw new FbError('role', 'Nick này không có quyền tạo bài trên Page ' + page.name + '.');
  return { id: page.id!, name: String(page.name ?? '').slice(0, 120), token: page.access_token! };
}

/** Confirms the token can publish on the Page; returns a short code on failure. */
export async function checkPageToken(page: { id: string; token: string }, app: { appId: string; appSecret: string }, fetcher: Fetcher = fetch): Promise<void> {
  const r = await fetcher(GRAPH + '/debug_token?' + new URLSearchParams({ input_token: page.token, access_token: app.appId + '|' + app.appSecret }));
  const v = await graphJson(r);
  const d = v.data as { is_valid?: boolean; type?: string; scopes?: string[]; profile_id?: string } | undefined;
  if (!r.ok || !d?.is_valid) throw new FbError('invalid', 'Facebook báo token Page không hợp lệ.');
  if (d.scopes && !d.scopes.includes('pages_manage_posts')) throw new FbError('scope', 'Token thiếu quyền pages_manage_posts. Tạo lại token và tick quyền này.');
}

/** Post text: the approved AI Facebook draft, then facts copied from D1 (never from the model). */
export function buildCaption(p: { facebook: string; name: string; sku: string; price_cents: number; currency: string; url: string }): string {
  const lines = [p.facebook.trim()];
  const price = p.price_cents > 0 ? formatMoney(p.price_cents, p.currency) : '';
  lines.push('');
  lines.push(`${p.name} · Mã ${p.sku}${price ? ' · Giá ' + price : ''}`);
  lines.push('Xem và đặt hàng: ' + p.url);
  return lines.join('\n').slice(0, 5000);
}

/** Publishes one photo with its caption. Returns the post id. */
export async function postPhoto(page: { id: string; token: string }, photo: Blob, caption: string, fetcher: Fetcher = fetch): Promise<string> {
  const form = new FormData();
  form.set('source', photo, 'photo.jpg');
  form.set('caption', caption);
  form.set('published', 'true');
  form.set('access_token', page.token);
  const r = await fetcher(GRAPH + '/' + page.id + '/photos', { method: 'POST', body: form });
  const v = await graphJson(r);
  const err = graphError(v);
  if (!r.ok || err) {
    if (err?.code === 190) throw new FbError('token_dead', 'token');
    if (err?.code === 4 || err?.code === 17 || err?.code === 32 || err?.code === 613) throw new FbError('rate_limited', 'rate');
    throw new FbError('fb_' + (err?.code ?? r.status) + (err?.sub ? '_' + err.sub : ''), err?.message ?? 'post failed');
  }
  const id = (v.post_id ?? v.id) as string | undefined;
  if (!id) throw new FbError('fb_no_id', 'no id');
  return String(id);
}

export function postUrl(fbPostId: string): string {
  return 'https://www.facebook.com/' + encodeURIComponent(fbPostId);
}
