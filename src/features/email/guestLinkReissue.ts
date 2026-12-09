import { getConfig } from '../../config';
import type { Order } from '../orders/db';
import { orderReference } from '../orders/number';
import type { EmailMessage } from './provider';
import { PALETTE, emailShell, emailButton, escapeHtml } from './layout';

/**
 * Build the guest-link reissue email. Sent when support rotates an order's
 * access token (a reported forwarded/leaked link): the previous links stop
 * working the moment the rotation lands, so this message is the only path the
 * replacement credential is allowed to travel — admin output never shows it.
 * `guestOrderUrl` is the tokenized /order/<token> link, an allowlisted
 * customer-email token position. `order.email` must be set.
 */
export function guestLinkReissueEmail(
  order: Order,
  storeName: string,
  guestOrderUrl: string,
): EmailMessage {
  const num = orderReference(order.public_id, order.id, getConfig().orderNumber);

  const text = [
    `Đây là liên kết mới đến đơn hàng #${num} tại ${storeName}.`,
    ``,
    `Các liên kết trong email trước không còn hiệu lực — hãy dùng liên kết mới:`,
    guestOrderUrl,
    ``,
    `Nếu bạn không yêu cầu liên kết mới, hãy bỏ qua email này; liên kết mới`,
    `vẫn hiển thị đơn hàng của bạn như bình thường.`,
  ].join('\n');

  const html = emailShell({
    storeName,
    heading: 'Liên kết đơn hàng mới',
    subheading: `Liên kết mới cho đơn hàng #${escapeHtml(num)}.`,
    body:
      `<p style="margin:0 0 16px;font-size:14px;line-height:1.6;color:${PALETTE.muted};">` +
      `Các liên kết trong email trước không còn hiệu lực — hãy dùng liên kết mới.</p>` +
      emailButton(guestOrderUrl, 'Xem đơn hàng'),
    footer: `Nếu bạn không yêu cầu liên kết mới, hãy bỏ qua email này.`,
  });

  return {
    to: order.email!,
    subject: `Liên kết đơn hàng mới tại ${storeName} (#${num})`,
    html,
    text,
  };
}
