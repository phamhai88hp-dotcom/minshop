import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { parseRange } from '../../../../features/media/range';
import { VideoError } from '../../../../features/video/jobs';
import { createJob, decide, getJob } from '../../../../features/video/store';
export const prerender = false;

// Signed-in Admin only (src/middleware.ts + permissions: area "Ảnh").
const back = (url: URL, query: string) => new Response(null, { status: 303, headers: { location: new URL('/admin/video?' + query, url).toString() } });

export const POST: APIRoute = async ({ request, url, params, locals }) => {
  if (request.headers.get('origin') !== url.origin) return new Response('Yêu cầu khác nguồn bị từ chối.', { status: 403 });
  const by = locals.adminUser?.username ?? '';
  let product = '';
  try {
    const form = await request.formData();
    product = String(form.get('product') ?? '').slice(0, 100);
    switch (params.action) {
      case 'create': {
        const pub = await createJob(form, by);
        return back(url, 'created=' + encodeURIComponent(pub) + '#v-' + pub);
      }
      case 'approve':
      case 'discard':
      case 'retry': {
        const pub = String(form.get('id') ?? '');
        await decide(pub, params.action, by);
        return back(url, 'done=' + params.action + '#v-' + encodeURIComponent(pub));
      }
      default:
        return new Response('Not found', { status: 404 });
    }
  } catch (err) {
    const msg = err instanceof VideoError ? err.message : 'Không thể hoàn thành yêu cầu. Thử lại sau ít phút.';
    if (!(err instanceof VideoError)) console.error(JSON.stringify({ event: 'nt_video_action_failed', message: err instanceof Error ? err.message : String(err) }));
    const keep = params.action === 'create' && product ? '&product=' + encodeURIComponent(product) : '';
    return back(url, 'error=' + encodeURIComponent(msg) + keep);
  }
};

// The private result (FILES bucket) for the Admin player and the download button.
// Byte ranges: iPhone Safari plays an MP4 only from 206 answers.
export const GET: APIRoute = async ({ request, url, params }) => {
  if (params.action !== 'file') return new Response('Not found', { status: 404 });
  const job = await getJob(url.searchParams.get('id') ?? '');
  const poster = url.searchParams.get('kind') === 'poster';
  const key = poster ? job?.poster_key : job?.video_key;
  if (!job || !key) return new Response('Không tìm thấy video.', { status: 404 });
  const head = await env.FILES.head(key);
  if (!head) return new Response('Không tìm thấy video.', { status: 404 });
  const headers = new Headers({
    'content-type': poster ? 'image/jpeg' : 'video/mp4',
    'cache-control': 'private, max-age=300',
    'accept-ranges': 'bytes',
    'x-content-type-options': 'nosniff',
  });
  if (url.searchParams.get('download') === '1' && !poster) {
    headers.set('content-disposition', `attachment; filename="${(job.sku ?? 'video').replace(/[^A-Za-z0-9_-]/g, '')}-video-${job.public_id.slice(0, 6)}.mp4"`);
  }
  const range = poster ? null : parseRange(request.headers.get('range'), head.size);
  if (range === 'invalid') {
    headers.set('content-range', `bytes */${head.size}`);
    return new Response(null, { status: 416, headers });
  }
  const obj = await env.FILES.get(key, range ? { range } : undefined);
  if (!obj) return new Response('Không tìm thấy video.', { status: 404 });
  if (range) {
    headers.set('content-range', `bytes ${range.offset}-${range.offset + range.length - 1}/${head.size}`);
    headers.set('content-length', String(range.length));
    return new Response(obj.body as unknown as BodyInit, { status: 206, headers });
  }
  headers.set('content-length', String(head.size));
  return new Response(obj.body as unknown as BodyInit, { headers });
};
