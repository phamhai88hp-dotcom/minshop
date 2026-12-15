// Telegram webhook for the web chat. Telegram signs each call with the secret
// set at connect time (X-Telegram-Bot-Api-Secret-Token); anything else is dropped.
import type { APIRoute } from 'astro';
import { readUpdate } from '../../../features/chat/chat-core';
import { handleTelegram, loadTelegram } from '../../../features/chat/chat';

export const prerender = false;

const ok = () => new Response('ok', { headers: { 'cache-control': 'no-store' } });

export const POST: APIRoute = async ({ request }) => {
  const c = await loadTelegram();
  const given = request.headers.get('x-telegram-bot-api-secret-token') ?? '';
  if (!c || given.length !== c.secret.length || !timingSafeEqual(given, c.secret)) return new Response('forbidden', { status: 403 });
  const m = readUpdate(await request.json().catch(() => null));
  if (m) {
    try { await handleTelegram(c, m); } catch { console.error(JSON.stringify({ event: 'nt_chat_telegram_failed' })); }
  }
  return ok(); // always 200 for a signed call, so Telegram does not retry forever
};

function timingSafeEqual(a: string, b: string): boolean {
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
