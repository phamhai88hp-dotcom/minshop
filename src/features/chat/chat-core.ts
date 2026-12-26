// Pure part of the web chat: input checks, the Telegram text, and reading a
// Telegram update. No D1, no network (see chat.ts).

export const MAX_NAME = 40;
export const MAX_BODY = 1000;

export function cleanName(raw: unknown): string | null {
  const s = String(raw ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_NAME);
  return s.length >= 1 ? s : null;
}

export function cleanBody(raw: unknown): string | null {
  const s = String(raw ?? '').replace(/\r\n?/g, '\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, MAX_BODY);
  return s.length >= 1 ? s : null;
}

/** Same-site path only (what page the shopper was on), never a full URL. */
export function cleanPage(raw: unknown): string {
  const s = String(raw ?? '');
  return s.startsWith('/') && !s.startsWith('//') ? s.slice(0, 200) : '';
}

/** A chat token from the browser: 32 hex characters. */
export function isChatToken(raw: unknown): raw is string {
  return typeof raw === 'string' && /^[0-9a-f]{32}$/.test(raw);
}

/** What the owner reads in Telegram for one shopper message. */
export function telegramText(name: string, body: string, pageUrl: string, first: boolean): string {
  const head = [`💬 ${name}${first ? ' (khách mới)' : ''}`];
  if (pageUrl) head.push(`Đang xem: ${pageUrl}`);
  return [...head, '', body, '', `↩️ Vuốt tin này sang trái để trả lời ${name}`].join('\n');
}

export interface TelegramMessage {
  chatId: number;
  chatType: string;
  text: string;
  replyTo: number | null;
}

/** The parts of a Telegram update we use, or null for anything else. */
export function readUpdate(update: unknown): TelegramMessage | null {
  const m = (update as { message?: Record<string, unknown> } | null)?.message;
  if (!m || typeof m !== 'object') return null;
  const chat = m.chat as { id?: unknown; type?: unknown } | undefined;
  const text = typeof m.text === 'string' ? m.text : typeof m.caption === 'string' ? m.caption : '';
  if (typeof chat?.id !== 'number') return null;
  const reply = m.reply_to_message as { message_id?: unknown } | undefined;
  return {
    chatId: chat.id,
    chatType: String(chat.type ?? ''),
    text,
    replyTo: typeof reply?.message_id === 'number' ? reply.message_id : null,
  };
}

/** Telegram bot token shape: "<digits>:<35 url-safe chars>". */
export function isBotToken(raw: string): boolean {
  return /^\d{5,15}:[A-Za-z0-9_-]{30,50}$/.test(raw);
}
