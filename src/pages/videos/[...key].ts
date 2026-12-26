import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { parseRange } from '../../features/media/range';

export const prerender = false;

// Short product clips (media/nt-clip-*.mp4). iPhone Safari only plays a video
// whose server answers byte-range requests with 206, so this route reads the
// requested range straight from R2. Keys are unique per clip: immutable.
const KEY = /^media\/nt-clip-[a-z0-9-]{8,80}\.mp4$/;

export const GET: APIRoute = async ({ params, request }) => {
  const key = params.key ?? '';
  if (!KEY.test(key)) return new Response('Not found', { status: 404 });
  const head = await env.BUCKET.head(key);
  if (!head) return new Response('Not found', { status: 404 });
  const size = head.size;
  const base = { 'content-type': 'video/mp4', 'accept-ranges': 'bytes', 'cache-control': 'public, max-age=31536000, immutable' };
  const range = parseRange(request.headers.get('range'), size);
  if (range === 'invalid') return new Response(null, { status: 416, headers: { ...base, 'content-range': `bytes */${size}` } });
  if (!range) {
    const obj = await env.BUCKET.get(key);
    if (!obj) return new Response('Not found', { status: 404 });
    return new Response(obj.body as unknown as BodyInit, { headers: { ...base, 'content-length': String(size) } });
  }
  const obj = await env.BUCKET.get(key, { range });
  if (!obj) return new Response('Not found', { status: 404 });
  return new Response(obj.body as unknown as BodyInit, {
    status: 206,
    headers: { ...base, 'content-length': String(range.length), 'content-range': `bytes ${range.offset}-${range.offset + range.length - 1}/${size}` },
  });
};
