import type { APIRoute } from 'astro';
import { json } from '../../../../features/integrations/nt-media-core.mjs';
import { cleanupQaData, listQaItems } from '../../../../features/qa/cleanup';
import { healthReport } from '../../../../features/qa/health';

export const prerender = false;

// The end-to-end check after each deploy (e2e/) uses these to find and remove
// the hidden test products it created. Only products carrying all QA marks
// (QA-E2E- SKU, "[QA tự động]" name, not for sale) are ever listed or removed.

// GET /api/admin/qa/items, GET /api/admin/qa/health (daily web check, read-only)
export const GET: APIRoute = async ({ params }) => {
  if (params.action === 'health') return json(await healthReport());
  if (params.action !== 'items') return json({ error: 'Not found' }, 404);
  const items = await listQaItems();
  return json({ items: items.map(({ public_id, slug, name, sku, active }) => ({ public_id, slug, name, sku, active })) });
};

// POST /api/admin/qa/cleanup
export const POST: APIRoute = async ({ request, url, params }) => {
  if (params.action !== 'cleanup') return json({ error: 'Not found' }, 404);
  if (request.headers.get('origin') !== url.origin) return json({ error: 'Yêu cầu khác nguồn bị từ chối.' }, 403);
  try {
    return json(await cleanupQaData());
  } catch (err) {
    console.error(JSON.stringify({ event: 'qa_cleanup_failed', message: (err as Error).message }));
    return json({ error: 'Dọn dữ liệu kiểm tra thất bại.' }, 500);
  }
};
