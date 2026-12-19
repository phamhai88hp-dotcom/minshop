import type { APIRoute } from 'astro';
import { setRequestState } from '../../../../features/orders/requests';
export const prerender = false;

const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), {
  status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'private, no-store' },
});

// Admin → Yêu cầu đặt hàng: drop a request (spam, customer changed their mind) or reopen it.
export const POST: APIRoute = async ({ request, url }) => {
  if (request.headers.get('origin') !== url.origin) return json({ error: 'Yêu cầu khác nguồn bị từ chối.' }, 403);
  const m = (await request.json().catch(() => null)) as { id?: unknown; action?: unknown } | null;
  const id = Number(m?.id);
  if (!Number.isSafeInteger(id) || id <= 0 || (m?.action !== 'drop' && m?.action !== 'reopen')) return json({ error: 'Yêu cầu không hợp lệ.' }, 400);
  const ok = await setRequestState(id, m.action === 'drop' ? 'dropped' : 'new');
  return ok ? json({ ok: true }) : json({ error: 'Không tìm thấy yêu cầu.' }, 404);
};
