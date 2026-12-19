// Web chat: D1 storage and the Telegram bridge. Shopper messages are copied to
// the owner's Telegram; a Telegram reply (swipe on the copy) or an Admin reply
// goes back to the shopper's chat box. Telegram bot token is kept encrypted.
import { env } from 'cloudflare:workers';
import { decryptSecret, encryptSecret } from '../secrets/crypto';
import { setSetting } from '../settings/db';
import { telegramText, type TelegramMessage } from './chat-core';

// ------------------------------------------------------------------ Telegram

interface TelegramConfig { token: string; secret: string; code: string; chatId: number | null; bot: string }
const CONFIG_KEY = 'enc:nt_telegram';

export async function loadTelegram(): Promise<TelegramConfig | null> {
  if (!env.SECRETS_KEK) return null;
  const row = await env.DB.prepare('SELECT value FROM settings WHERE key = ?').bind(CONFIG_KEY).first<{ value: string }>();
  const plain = row ? await decryptSecret(env.SECRETS_KEK, row.value) : null;
  try { return plain ? (JSON.parse(plain) as TelegramConfig) : null; } catch { return null; }
}

async function saveTelegram(c: TelegramConfig | null): Promise<void> {
  if (!env.SECRETS_KEK) throw new Error('vault');
  await setSetting(env.DB, CONFIG_KEY, c ? await encryptSecret(env.SECRETS_KEK, JSON.stringify(c)) : null);
  // Plain on/off flag the storefront reads with the other settings (no decrypt per page).
  await setSetting(env.DB, 'nt_chat_on', c?.chatId ? '1' : null);
}

async function tg<T>(token: string, method: string, body: Record<string, unknown>): Promise<T | null> {
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    });
    const data = (await res.json()) as { ok: boolean; result?: T };
    return data.ok ? (data.result ?? null) : null;
  } catch {
    return null;
  }
}

const hex = (n: number) => [...crypto.getRandomValues(new Uint8Array(n))].map((b) => b.toString(16).padStart(2, '0')).join('');

/** Admin "Kết nối": check the token, point the bot's webhook here, wait for /start <code>. */
export async function connectTelegram(token: string, origin: string): Promise<{ bot: string; code: string } | null> {
  const me = await tg<{ username: string }>(token, 'getMe', {});
  if (!me) return null;
  const config: TelegramConfig = { token, secret: hex(24), code: hex(4), chatId: null, bot: me.username };
  const hooked = await tg<boolean>(token, 'setWebhook', {
    url: `${origin}/api/chat/telegram`, secret_token: config.secret, allowed_updates: ['message'], drop_pending_updates: true,
  });
  if (!hooked) return null;
  await saveTelegram(config);
  return { bot: config.bot, code: config.code };
}

export async function disconnectTelegram(): Promise<void> {
  const c = await loadTelegram();
  if (c) await tg(c.token, 'deleteWebhook', {});
  await saveTelegram(null);
}

const send = (c: TelegramConfig, text: string, replyTo?: number) =>
  tg<{ message_id: number }>(c.token, 'sendMessage', {
    chat_id: c.chatId, text, link_preview_options: { is_disabled: true },
    ...(replyTo ? { reply_parameters: { message_id: replyTo, allow_sending_without_reply: true } } : {}),
  });

/** Webhook: link the owner's chat once, then turn swipe-replies into shop messages. */
export async function handleTelegram(c: TelegramConfig, m: TelegramMessage): Promise<void> {
  if (c.chatId === null) {
    if (m.chatType === 'private' && m.text.trim() === `/start ${c.code}`) {
      await saveTelegram({ ...c, chatId: m.chatId });
      await tg(c.token, 'sendMessage', { chat_id: m.chatId, text: '✅ Đã kết nối. Tin khách nhắn trên web sẽ hiện ở đây. Vuốt tin của khách sang trái rồi gõ để trả lời.' });
    }
    return;
  }
  if (m.chatId !== c.chatId || !m.text.trim()) return; // only the owner's chat
  const row = m.replyTo
    ? await env.DB.prepare('SELECT chat_id FROM nt_chat_messages WHERE tg_message_id = ? LIMIT 1').bind(m.replyTo).first<{ chat_id: number }>()
    : null;
  if (!row) {
    await send(c, 'Anh/chị vuốt tin của khách sang trái rồi gõ, để tin trả lời đến đúng khách.');
    return;
  }
  await addShopMessage(row.chat_id, m.text);
}

// ---------------------------------------------------------------------- chats

export class ChatLimitError extends Error {}

export interface ChatMessage { id: number; sender: 'khach' | 'shop'; body: string; created_at: string }

export async function startChat(name: string): Promise<string> {
  // A real day is a handful of new chats; this caps a bot that ignores the edge limiter.
  const n = await env.DB.prepare("SELECT COUNT(*) AS n FROM nt_chats WHERE created_at >= datetime('now','-1 hour')").first<{ n: number }>();
  if ((n?.n ?? 0) >= 60) throw new ChatLimitError();
  const token = hex(16);
  await env.DB.prepare('INSERT INTO nt_chats(token, name) VALUES (?, ?)').bind(token, name).run();
  return token;
}

async function chatByToken(token: string) {
  return env.DB.prepare('SELECT id, name FROM nt_chats WHERE token = ?').bind(token).first<{ id: number; name: string }>();
}

/** Store a shopper message and copy it to Telegram. Null = unknown chat. */
export async function addCustomerMessage(token: string, body: string, page: string, origin: string): Promise<boolean | null> {
  const chat = await chatByToken(token);
  if (!chat) return null;
  const n = await env.DB.prepare(
    "SELECT COUNT(*) AS recent, (SELECT COUNT(*) FROM nt_chat_messages WHERE chat_id = ?1) AS total FROM nt_chat_messages WHERE chat_id = ?1 AND sender = 'khach' AND created_at >= datetime('now','-1 hour')",
  ).bind(chat.id).first<{ recent: number; total: number }>();
  if ((n?.recent ?? 0) >= 30) throw new ChatLimitError();
  const id = (await env.DB.prepare('INSERT INTO nt_chat_messages(chat_id, sender, body, page) VALUES (?, ?, ?, ?) RETURNING id')
    .bind(chat.id, 'khach', body, page).first<{ id: number }>())!.id;
  await env.DB.prepare("UPDATE nt_chats SET unread = unread + 1, last_at = datetime('now') WHERE id = ?").bind(chat.id).run();
  const c = await loadTelegram();
  if (c?.chatId) {
    const sent = await send(c, telegramText(chat.name, body, page ? origin + page : '', (n?.total ?? 0) === 0));
    if (sent) await env.DB.prepare('UPDATE nt_chat_messages SET tg_message_id = ? WHERE id = ?').bind(sent.message_id, id).run();
  }
  return true;
}

export async function addShopMessage(chatId: number, body: string): Promise<void> {
  await env.DB.batch([
    env.DB.prepare('INSERT INTO nt_chat_messages(chat_id, sender, body) VALUES (?, ?, ?)').bind(chatId, 'shop', body.slice(0, 2000)),
    env.DB.prepare("UPDATE nt_chats SET unread = 0, last_at = datetime('now') WHERE id = ?").bind(chatId),
  ]);
}

/** Messages after `after` for the shopper's box. Null = unknown chat. */
export async function pollChat(token: string, after: number): Promise<{ name: string; messages: ChatMessage[] } | null> {
  const chat = await chatByToken(token);
  if (!chat) return null;
  const { results } = await env.DB.prepare(
    'SELECT id, sender, body, created_at FROM nt_chat_messages WHERE chat_id = ? AND id > ? ORDER BY id LIMIT 100',
  ).bind(chat.id, after).all<ChatMessage>();
  return { name: chat.name, messages: results ?? [] };
}

// ---------------------------------------------------------------------- Admin

export interface ChatSummary { id: number; name: string; unread: number; last_at: string; last_body: string; page: string }

export async function listChats(limit = 50): Promise<ChatSummary[]> {
  const { results } = await env.DB.prepare(
    `SELECT c.id, c.name, c.unread, c.last_at,
            (SELECT body FROM nt_chat_messages m WHERE m.chat_id = c.id ORDER BY m.id DESC LIMIT 1) AS last_body,
            (SELECT page FROM nt_chat_messages m WHERE m.chat_id = c.id AND m.page <> '' ORDER BY m.id DESC LIMIT 1) AS page
       FROM nt_chats c WHERE EXISTS (SELECT 1 FROM nt_chat_messages m WHERE m.chat_id = c.id)
      ORDER BY c.last_at DESC LIMIT ?`,
  ).bind(limit).all<ChatSummary>();
  return results ?? [];
}

export async function chatMessages(chatId: number): Promise<Array<ChatMessage & { page: string }>> {
  const { results } = await env.DB.prepare(
    'SELECT id, sender, body, page, created_at FROM nt_chat_messages WHERE chat_id = ? ORDER BY id DESC LIMIT 200',
  ).bind(chatId).all<ChatMessage & { page: string }>();
  return (results ?? []).reverse();
}

export function countUnreadChats(): Promise<number> {
  return env.DB.prepare('SELECT COUNT(*) AS n FROM nt_chats WHERE unread > 0').first<{ n: number }>().then((r) => r?.n ?? 0);
}

/** Cron: chats idle for 30 days hold personal data for no reason. */
export async function purgeOldChats(): Promise<number> {
  await env.DB.prepare("DELETE FROM nt_chat_messages WHERE chat_id IN (SELECT id FROM nt_chats WHERE last_at < datetime('now','-30 days'))").run();
  const r = await env.DB.prepare("DELETE FROM nt_chats WHERE last_at < datetime('now','-30 days')").run();
  return r.meta.changes ?? 0;
}
