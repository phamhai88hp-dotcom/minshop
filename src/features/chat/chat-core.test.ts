import { describe, expect, it } from 'vitest';
import { cleanBody, cleanName, cleanPage, isBotToken, isChatToken, readUpdate, telegramText } from './chat-core';

describe('chat input', () => {
  it('cleans names and bodies', () => {
    expect(cleanName('  Chị   Lan ')).toBe('Chị Lan');
    expect(cleanName('   ')).toBeNull();
    expect(cleanName('x'.repeat(99))).toHaveLength(40);
    expect(cleanBody('a\r\n\n\n\nb')).toBe('a\n\nb');
    expect(cleanBody('')).toBeNull();
  });
  it('keeps only same-site page paths', () => {
    expect(cleanPage('/products/binh')).toBe('/products/binh');
    expect(cleanPage('//evil.example')).toBe('');
    expect(cleanPage('https://evil.example')).toBe('');
  });
  it('checks tokens', () => {
    expect(isChatToken('0123456789abcdef0123456789abcdef')).toBe(true);
    expect(isChatToken('../../etc')).toBe(false);
    expect(isBotToken('123456789:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw')).toBe(true);
    expect(isBotToken('hello')).toBe(false);
  });
});

describe('telegram', () => {
  it('formats a shopper message', () => {
    const t = telegramText('Lan', 'Bình này cao bao nhiêu?', 'https://shop.vn/products/binh', true);
    expect(t).toContain('💬 Lan (khách mới)');
    expect(t).toContain('Đang xem: https://shop.vn/products/binh');
    expect(t).toContain('Bình này cao bao nhiêu?');
    expect(telegramText('Lan', 'Hi', '', false)).not.toContain('Đang xem');
  });
  it('reads replies', () => {
    expect(readUpdate({ message: { chat: { id: 5, type: 'private' }, text: 'Dạ 30cm', reply_to_message: { message_id: 9 } } }))
      .toEqual({ chatId: 5, chatType: 'private', text: 'Dạ 30cm', replyTo: 9 });
    expect(readUpdate({ edited_message: {} })).toBeNull();
    expect(readUpdate(null)).toBeNull();
  });
});
