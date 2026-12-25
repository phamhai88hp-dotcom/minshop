import type { APIRoute } from 'astro';
import { approveDraft, checkPhotos, classifyPhotos, classifyProduct, reviewRun, draftStatus, DraftError, fillFromNotes, generateDraft, queueDraft, rejectDraft, saveNotes } from '../../../../features/integrations/nt-content';
import { json, readJson } from '../../../../features/integrations/nt-media-core.mjs';
export const prerender = false;

const ITEM = /^[A-Za-z0-9_-]{8,100}$/;
const validId = (v: unknown) => Number.isSafeInteger(Number(v)) && Number(v) > 0;

export const POST: APIRoute = async ({ request, url, params, locals }) => {
  try {
    if (request.headers.get('origin') !== url.origin) return json({ error: 'Yêu cầu khác nguồn bị từ chối.' }, 403);
    // Photos for the checklist come resized by the browser (≤3 × ~300 KB base64).
    const m = await readJson(request, params.action === 'classify' ? 1_700_000 : 32768);
    switch (params.action) {
      // Save the owner's free text and draft right away (one Gemini call).
      case 'compose': {
        const item = String(m.item_id ?? '');
        if (!ITEM.test(item)) return json({ error: 'SKU không hợp lệ.' }, 400);
        if (typeof m.notes === 'string') await saveNotes(item, m.notes);
        const id = await queueDraft(item, true);
        if (!id) return json({ error: 'Không tìm thấy SKU.' }, 404);
        // Drafting can take 10–60 s. Answer at once and draft in the background
        // (phones drop long requests: Safari "Load failed"); the page polls
        // "status", and the 5-minute cron retries anything left queued.
        const work = generateDraft(id).catch((err) => {
          console.error(JSON.stringify({ event: 'nt_content_draft_failed', message: err instanceof Error ? err.message : String(err) }));
        });
        const ctx = (locals as { cfContext?: { waitUntil(p: Promise<unknown>): void } }).cfContext;
        if (ctx) ctx.waitUntil(work); else await work;
        return json({ id, state: 'queued' });
      }
      case 'status': {
        if (!validId(m.id)) return json({ error: 'Bản nháp không hợp lệ.' }, 400);
        return json(await draftStatus(Number(m.id)));
      }
      // Product form "AI điền giúp": returns suggestions only, writes nothing.
      case 'extract':
        if (typeof m.notes !== 'string') return json({ error: 'Thiếu mô tả.' }, 400);
        return json(await fillFromNotes(m.notes));
      // Checklist phân loại + tên gợi ý from 1–3 photos: suggestions only, writes nothing.
      case 'classify':
        return json(await classifyPhotos(checkPhotos(m.photos)));
      // Same checklist on a product already in the shop (Kiểm AI phân loại page): reads only.
      case 'classify-product':
        return json(await classifyProduct(String(m.product_id ?? '')));
      // Owner only (Hải 2026-12-25: người duyệt chỉ anh): approve or reject one AI run.
      case 'classify-review': {
        const user = (locals as { adminUser?: { owner: boolean; username: string; name: string } }).adminUser;
        if (!user?.owner) return json({ error: 'Chỉ chủ cửa hàng được duyệt nhóm.' }, 403);
        if (!validId(m.run_id)) return json({ error: 'Lượt AI không hợp lệ.' }, 400);
        const decision = m.decision === 'reject' ? 'reject' : m.decision === 'approve' ? 'approve' : null;
        if (!decision) return json({ error: 'Thiếu quyết định.' }, 400);
        return json(await reviewRun(Number(m.run_id), decision, typeof m.code === 'string' ? m.code : null, String(m.reason ?? ''), user.name || user.username));
      }
      case 'approve':
        if (!validId(m.id)) return json({ error: 'Bản nháp không hợp lệ.' }, 400);
        await approveDraft(Number(m.id), m);
        return json({ approved: true });
      case 'reject':
        if (!validId(m.id)) return json({ error: 'Bản nháp không hợp lệ.' }, 400);
        await rejectDraft(Number(m.id));
        return json({ rejected: true });
      default:
        return json({ error: 'Not found' }, 404);
    }
  } catch (err) {
    if (err instanceof DraftError) return json({ error: err.message }, err.status);
    const status = (err as { status?: number })?.status;
    if (status) return json({ error: (err as Error).message }, status);
    console.error(JSON.stringify({ event: 'nt_content_action_failed', message: err instanceof Error ? err.message : String(err) }));
    return json({ error: 'Không thể hoàn thành yêu cầu.' }, 500);
  }
};
