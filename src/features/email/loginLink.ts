import type { EmailMessage } from './provider';
import { PALETTE, emailShell, emailButton } from './layout';

/** Passwordless sign-in email — a single-use, short-lived magic link. */
export function loginLinkEmail(to: string, link: string, storeName: string): EmailMessage {
  const subject = `Đăng nhập vào ${storeName}`;
  const text = `Bấm liên kết để đăng nhập vào ${storeName}:\n\n${link}\n\nLiên kết hết hạn sau 15 phút. Nếu bạn không yêu cầu, hãy bỏ qua email này.`;
  const html = emailShell({
    storeName,
    heading: 'Đăng nhập',
    subheading: 'Liên kết hết hạn sau 15 phút và chỉ sử dụng một lần.',
    body:
      emailButton(link, 'Đăng nhập') +
      `<p style="margin:0;font-size:12px;line-height:1.6;color:${PALETTE.muted};">
        Button not working? Paste this into your browser:<br>
        <a href="${link}" style="color:${PALETTE.muted};word-break:break-all;">${link}</a>
      </p>`,
    footer: "Nếu bạn không yêu cầu, hãy bỏ qua email này.",
  });
  return { to, subject, html, text };
}
