// Public web chat API (no account). POST {action:'start', name} → {token};
// POST {action:'send', token, body, page}; GET ?t=token&after=id → new messages.
// Same-origin only; the token is the chat's only key.
import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { publicOrigin } from '../../../features/http/origin';
import { getSetting } from '../../../features/settings/db';
import { cleanBody, cleanName, cleanPage, isChatToken } from '../../../features/chat/chat-core';
import { ChatLimitError, addCustomerMessage, pollChat, startChat } from '../../../features/chat/chat';

export const prerender = false;

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

export const GET: APIRoute = async ({ url }) => {
  const token = url.searchParams.get('t');
  if (!isChatToken(token)) return json({ error: 'Không tìm thấy cuộc chat.' }, 404);
  const after = Math.max(0, Number(url.searchParams.get('after')) || 0);
  const chat = await pollChat(token, after);
  return chat ? json(chat) : json({ error: 'Không tìm thấy cuộc chat.' }, 404);
};

export const POST: APIRoute = async ({ request, url }) => {
  if (request.headers.get('origin') !== url.origin) return json({ error: 'Không gửi được.' }, 403);
  if (Number(request.headers.get('content-length') ?? 0) > 8000) return json({ error: 'Tin nhắn quá dài.' }, 413);
  if ((await getSetting(env.DB, 'nt_chat_on')) !== '1') return json({ error: 'Shop chưa bật chat.' }, 404);
  const data = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  try {
    if (data?.action === 'start') {
      const name = cleanName(data.name);
      if (!name) return json({ error: 'Anh/chị nhập tên giúp shop nhé.' }, 400);
      return json({ token: await startChat(name), name });
    }
    if (data?.action === 'send' && isChatToken(data.token)) {
      const body = cleanBody(data.body);
      if (!body) return json({ error: 'Tin nhắn trống.' }, 400);
      const ok = await addCustomerMessage(data.token, body, cleanPage(data.page), publicOrigin(url.origin, env.CANONICAL_ORIGIN));
      return ok ? json({ ok: true }) : json({ error: 'Không tìm thấy cuộc chat.' }, 404);
    }
  } catch (err) {
    if (err instanceof ChatLimitError) return json({ error: 'Anh/chị nhắn nhanh quá, vui lòng chờ ít phút.' }, 429);
    console.error(JSON.stringify({ event: 'nt_chat_failed' }));
    return json({ error: 'Không gửi được, vui lòng thử lại.' }, 500);
  }
  return json({ error: 'Không gửi được.' }, 400);
};
