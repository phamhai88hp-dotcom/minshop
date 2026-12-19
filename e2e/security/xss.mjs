// XSS in a REAL browser: pages holding the malicious product name, chat message
// and search text are opened; any script that runs would raise an alert dialog.
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { B, OWNER_PW, ROOT, login, rec, randomIp } from './lib.mjs';
const { chromium } = createRequire(join(ROOT, 'e2e', 'package.json'))('@playwright/test');

export async function runXssBrowser() {
  const cookie = (await login('admin', OWNER_PW, randomIp())).cookie.split('=')[1];
  const browser = await chromium.launch(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {});
  const ctx = await browser.newContext();
  await ctx.addCookies([{ name: 'admin_session', value: cookie, url: B }]);
  const page = await ctx.newPage();
  let dialogs = 0;
  page.on('dialog', (d) => { dialogs++; d.dismiss(); });
  const opened = [];
  const go = async (p) => { await page.goto(B + p, { waitUntil: 'networkidle' }).catch(() => {}); await page.waitForTimeout(300); opened.push(p); };
  await go('/products');
  const slug = await page.locator('a[href^="/products/binh-thu"]').first().getAttribute('href').catch(() => null);
  if (slug) await go(slug);
  await go('/search?q=' + encodeURIComponent('"><img src=x onerror=alert(9)>'));
  for (const p of ['/admin/products', '/admin/orders/yeu-cau', '/admin/orders/chat']) await go(p);
  const chat = await page.locator('a[href*="/admin/orders/chat?"]').first().getAttribute('href').catch(() => null);
  if (chat) await go(chat);
  await browser.close();
  rec('xss', `Mở ${opened.length} trang có mã độc bằng trình duyệt thật: không mã nào chạy`, dialogs === 0 && !!slug && !!chat, `${dialogs} hộp thoại${slug ? '' : '; thiếu trang sản phẩm thử'}${chat ? '' : '; thiếu cuộc chat thử'}`);
}
