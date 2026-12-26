-- Web chat (additive only). A shopper types a name and chats from any page;
-- each message is forwarded to the owner's Telegram, and the owner's Telegram
-- reply (or an Admin reply) comes back to the shopper's chat box.
-- No account: the browser keeps a random 128-bit token for its chat.
-- Chats idle for 30 days are deleted by the cron (personal data).
CREATE TABLE IF NOT EXISTS nt_chats (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  token TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  unread INTEGER NOT NULL DEFAULT 0,  -- shopper messages since the last shop reply
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS nt_chats_last ON nt_chats(last_at DESC);

CREATE TABLE IF NOT EXISTS nt_chat_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  chat_id INTEGER NOT NULL REFERENCES nt_chats(id) ON DELETE CASCADE,
  sender TEXT NOT NULL CHECK(sender IN ('khach','shop')),
  body TEXT NOT NULL,
  page TEXT NOT NULL DEFAULT '',      -- page path the shopper was on
  tg_message_id INTEGER,              -- the Telegram copy, so a reply finds the chat
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS nt_chat_messages_chat ON nt_chat_messages(chat_id, id);
CREATE INDEX IF NOT EXISTS nt_chat_messages_tg ON nt_chat_messages(tg_message_id);
