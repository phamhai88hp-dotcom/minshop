import type { APIRoute } from 'astro';
import {
  EXTERNAL_ACTIONS, ExternalOrderError, MAX_EVIDENCE_BYTES, extractFromImage, extractFromText, readEvidence, saveExternalOrders, updateExternalOrder,
  type Evidence,
} from '../../../../../features/orders/external';
import { validateSave, type SaveOrder } from '../../../../../features/orders/external-core';
import { setRequestState } from '../../../../../features/orders/requests';
import { parseOrderOrLegacyPublicId } from '../../../../../features/ids/publicId';
export const prerender = false;

const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), {
  status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'private, no-store' },
});

function failure(err: unknown): Response {
  if (err instanceof ExternalOrderError) return json({ error: err.message }, err.status);
  console.error(JSON.stringify({ event: 'nt_external_order_action_failed', message: err instanceof Error ? err.message.slice(0, 120) : 'error' }));
  return json({ error: 'Không thể hoàn thành yêu cầu. Thử lại.' }, 500);
}

// Evidence viewer: /api/admin/orders/external/evidence?key=order-evidence/...
export const GET: APIRoute = async ({ params, url }) => {
  if (params.action !== 'evidence') return json({ error: 'Not found' }, 404);
  const key = url.searchParams.get('key') ?? '';
  if (!/^order-evidence\/\d{4}-\d{2}\/[0-9a-f-]{36}\/[a-z0-9._-]{1,60}$/.test(key)) return json({ error: 'Không có bằng chứng này.' }, 404);
  try { return await readEvidence(key); } catch (err) { return failure(err); }
};

export const POST: APIRoute = async ({ request, url, params, locals }) => {
  if (request.headers.get('origin') !== url.origin) return json({ error: 'Yêu cầu khác nguồn bị từ chối.' }, 403);
  try {
    switch (params.action) {
      case 'extract-text': {
        const m = (await request.json().catch(() => null)) as { text?: unknown } | null;
        if (typeof m?.text !== 'string') return json({ error: 'Thiếu nội dung tin nhắn.' }, 400);
        return json(await extractFromText(m.text));
      }
      case 'extract-image': {
        const m = (await request.json().catch(() => null)) as { mime?: unknown; base64?: unknown } | null;
        if (typeof m?.mime !== 'string' || typeof m?.base64 !== 'string') return json({ error: 'Thiếu ảnh.' }, 400);
        return json(await extractFromImage(m.mime, m.base64));
      }
      case 'save': {
        const len = Number(request.headers.get('content-length') ?? 0);
        if (len > MAX_EVIDENCE_BYTES + 512 * 1024) return json({ error: 'File bằng chứng quá lớn (tối đa 10 MB).' }, 413);
        const f = await request.formData();
        let payload: { orders?: unknown; kind?: unknown; ai_provider?: unknown; request_id?: unknown };
        try { payload = JSON.parse(String(f.get('payload') ?? '')); } catch { return json({ error: 'Dữ liệu đơn không hợp lệ.' }, 400); }
        const raw = Array.isArray(payload.orders) ? payload.orders : [];
        if (!raw.length || raw.length > 200) return json({ error: 'Không có đơn nào để lưu (tối đa 200 đơn một lần).' }, 400);
        // Validate everything first: an error in one order is shown on that order.
        const checked = raw.map((o) => validateSave(o));
        if (checked.some((c) => 'error' in c)) {
          return json({ results: checked.map((c, index) => ('error' in c ? { index, ok: false, error: c.error } : { index, ok: false, error: '' })) }, 400);
        }
        const kind = ['text', 'image', 'sheet', 'manual'].includes(String(payload.kind)) ? (String(payload.kind) as Evidence['kind']) : 'manual';
        let evidence: Evidence | null = null;
        const file = f.get('file');
        const text = f.get('text');
        if (file && typeof file === 'object' && 'arrayBuffer' in file && (file as File).size) {
          const fl = file as File;
          evidence = { bytes: await fl.arrayBuffer(), name: fl.name || 'bang-chung', mime: fl.type || 'application/octet-stream', kind };
        } else if (typeof text === 'string' && text.trim()) {
          evidence = { bytes: new TextEncoder().encode(text.slice(0, 20000)).buffer as ArrayBuffer, name: 'tin-nhan.txt', mime: 'text/plain; charset=utf-8', kind };
        }
        const user = (locals as { adminUser?: { username?: string; name?: string } }).adminUser;
        const provider = typeof payload.ai_provider === 'string' ? payload.ai_provider.slice(0, 80) : null;
        const orders = checked.map((c) => (c as { ok: SaveOrder }).ok);
        const results = await saveExternalOrders(orders, evidence, user?.username || user?.name || '', provider);
        // Made from a shopper's request (Yêu cầu đặt hàng → Tạo đơn): close it, linked to the order.
        const requestId = Number(payload.request_id);
        const made = results.find((r) => r.ok && r.url);
        if (made && Number.isSafeInteger(requestId) && requestId > 0) {
          await setRequestState(requestId, 'done', made.url!.split('/').pop() ?? null).catch(() => {});
        }
        return json({ results }, results.every((r) => r.ok) ? 200 : 207);
      }
      case 'update': {
        const m = (await request.json().catch(() => null)) as { public_id?: unknown; action?: unknown } | null;
        const id = parseOrderOrLegacyPublicId(String(m?.public_id ?? ''), 'order');
        const action = EXTERNAL_ACTIONS.find((a) => a === m?.action);
        if (!id || !action) return json({ error: 'Yêu cầu không hợp lệ.' }, 400);
        await updateExternalOrder(id, action);
        return json({ ok: true });
      }
      default:
        return json({ error: 'Not found' }, 404);
    }
  } catch (err) {
    return failure(err);
  }
};
