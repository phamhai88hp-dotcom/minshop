import type { APIRoute } from 'astro';
import { RequestLimitError, deleteTemplate, saveTemplate } from '../../../../features/orders/requests';
import { clean, cleanNote } from '../../../../features/orders/request-core';
export const prerender = false;

const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), {
  status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'private, no-store' },
});

// Admin → Mẫu trả lời: save or delete one template.
export const POST: APIRoute = async ({ request, url }) => {
  if (request.headers.get('origin') !== url.origin) return json({ error: 'Yêu cầu khác nguồn bị từ chối.' }, 403);
  const m = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const id = m?.id == null || m.id === '' ? null : Number(m.id);
  if (id !== null && (!Number.isSafeInteger(id) || id <= 0)) return json({ error: 'Mẫu không hợp lệ.' }, 400);
  if (m?.action === 'delete') {
    if (!id) return json({ error: 'Mẫu không hợp lệ.' }, 400);
    await deleteTemplate(id);
    return json({ ok: true });
  }
  const grp = clean(m?.grp, 40), title = clean(m?.title, 80), body = cleanNote(m?.body, 2000);
  const position = Math.max(0, Math.min(10000, Math.round(Number(m?.position) || 0)));
  if (!grp || !title || !body) return json({ error: 'Cần đủ Nhóm, Tên mẫu và Nội dung.' }, 400);
  try {
    await saveTemplate({ id, grp, title, body, position });
  } catch (err) {
    if (err instanceof RequestLimitError) return json({ error: 'Tối đa 300 mẫu.' }, 400);
    throw err;
  }
  return json({ ok: true });
};
