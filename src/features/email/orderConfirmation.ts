import { formatPrice, getConfig } from '../../config';
import type { Order, OrderItemWithImage, ShippingAddress } from '../orders/db';
import { orderReference } from '../orders/number';
import {
  productEmailImageUrl,
  type ImageDelivery,
} from '../products/image';
import { carrierName, trackingUrl } from '../orders/tracking';
import type { EmailMessage } from './provider';
import {
  PALETTE,
  emailShell,
  emailButton,
  emailLabel,
  emailItemsTable,
  escapeHtml,
  type TotalRow,
} from './layout';

/** A 48px product thumbnail cell (absolute URL so email clients can fetch it).
 *  `new URL` resolves both an absolute image base (R2 domain) and the relative
 *  /images route against the site origin. */
const thumbCell = (
  imageKey: string | null,
  baseUrl: string,
  imageDelivery: ImageDelivery,
): string => {
  const src = productEmailImageUrl(
    imageKey,
    baseUrl,
    getConfig().images.baseUrl,
    imageDelivery,
  );
  return `<td style="width:60px;padding:10px 0;border-bottom:1px solid ${PALETTE.line};"><img src="${escapeHtml(src)}" width="48" height="48" alt="" style="display:block;border-radius:4px;object-fit:cover;background:${PALETTE.paper};" /></td>`;
};

/** Shipping / discount / tax / total, in the order they appear on a receipt. */
function totalRows(order: Order, money: (cents: number) => string): TotalRow[] {
  return [
    ...(order.shipping_cents > 0 ? [{ label: 'Vận chuyển', amount: money(order.shipping_cents) }] : []),
    ...(order.discount_cents > 0
      ? [{ label: 'Giảm giá', amount: `&minus;${money(order.discount_cents)}` }]
      : []),
    ...(order.tax_cents > 0 ? [{ label: 'Thuế', amount: money(order.tax_cents) }] : []),
    { label: 'Tổng cộng', amount: money(order.amount_total_cents), strong: true },
  ];
}

/** One-line-per-field shipping address, blank lines dropped. */
function formatShipAddress(order: Order): string {
  if (!order.ship_address) return '-';
  const a = JSON.parse(order.ship_address) as ShippingAddress;
  return [
    a.name,
    a.line1,
    a.line2,
    [a.city, a.state, a.postal].filter(Boolean).join(', '),
    a.country,
  ]
    .filter(Boolean)
    .join('\n');
}

/**
 * Build the order-confirmation email for a paid order. `order.email` must be set.
 * `baseUrl` is the site origin (e.g. https://shop.example.com) for the order link.
 */
export function orderConfirmationEmail(
  order: Order,
  items: OrderItemWithImage[],
  baseUrl: string,
  storeName: string,
  imageDelivery: ImageDelivery = 'original',
  /** Tokenized guest link (allowlisted email position); null = omit the link. */
  guestOrderUrl?: string | null,
): EmailMessage {
  const cfg = getConfig();
  const num = orderReference(order.public_id, order.id, cfg.orderNumber);
  const money = (cents: number) => formatPrice(cents, order.currency);
  const orderUrl = guestOrderUrl ?? null;
  const hasDigital = items.some((item) => Boolean(item.file_key));

  const rows = items.map(
    (it) => `${it.name} × ${it.quantity}: ${money(it.price_cents * it.quantity)}`,
  );

  const text = [
    `Cảm ơn bạn đã đặt hàng!`,
    ``,
    `Đơn hàng #${num}, ${storeName}`,
    ``,
    ...rows,
    ...(order.shipping_cents > 0 ? [`Vận chuyển: ${money(order.shipping_cents)}`] : []),
    ...(order.discount_cents > 0 ? [`Giảm giá: -${money(order.discount_cents)}`] : []),
    ...(order.tax_cents > 0 ? [`Thuế: ${money(order.tax_cents)}`] : []),
    `Tổng cộng: ${money(order.amount_total_cents)}`,
    ...(hasDigital && orderUrl ? [``, `Tệp tải xuống của bạn đã sẵn sàng.`] : []),
    ...(orderUrl ? [``, `Xem đơn hàng: ${orderUrl}`] : []),
  ].join('\n');

  const html = emailShell({
    storeName,
    heading: 'Cảm ơn bạn đã đặt hàng',
    subheading: `Đơn hàng #${num} đã được xác nhận. Chúng tôi sẽ gửi email khi đơn được giao cho đơn vị vận chuyển.`,
    body:
      emailItemsTable(
        items.map((it) => ({
          thumb: thumbCell(it.image_key, baseUrl, imageDelivery),
          name: it.name,
          quantity: it.quantity,
          amount: money(it.price_cents * it.quantity),
        })),
        totalRows(order, money),
      ) +
      (hasDigital && orderUrl
        ? `<p style="margin:20px 0 0;font-size:14px;">Tệp tải xuống của bạn đã sẵn sàng.</p>`
        : '') +
      (orderUrl ? emailButton(orderUrl, 'Xem đơn hàng') : ''),
    footer: `Nếu có câu hỏi về đơn hàng, hãy trả lời email này.`,
  });

  return {
    to: order.email!,
    subject: `Đơn hàng #${num} tại ${storeName}`,
    html,
    text,
  };
}

/**
 * Build the store-owner "new order" notification. `to` is the owner address;
 * `baseUrl` is the site origin for the admin order link.
 */
export function orderNotificationEmail(
  order: Order,
  items: OrderItemWithImage[],
  to: string,
  baseUrl: string,
  storeName: string,
  imageDelivery: ImageDelivery = 'original',
): EmailMessage {
  const publicId = order.public_id ?? '—';
  // ASCII hyphen on purpose: a non-ASCII char anywhere in a header forces RFC
  // 2047 encoded-words, which read as "=?utf-8?b?...?=" in raw logs. The em
  // dashes in the BODY are fine — bodies declare their charset.
  const subjectPublicId = order.public_id ? ` - ${order.public_id}` : '';
  const money = (cents: number) => formatPrice(cents, order.currency);
  const shipText = formatShipAddress(order);
  const adminUrl = `${baseUrl}/admin/orders/${order.public_id ?? order.id}`;

  const rows = items.map(
    (it) => `${it.name} × ${it.quantity}: ${money(it.price_cents * it.quantity)}`,
  );

  const text = [
    `Đơn hàng mới #${order.id}`,
    `Mã công khai: ${publicId}`,
    ``,
    `Khách hàng: ${order.email ?? '-'}`,
    ``,
    `Giao đến:`,
    shipText,
    ``,
    ...rows,
    ...(order.shipping_cents > 0 ? [`Vận chuyển: ${money(order.shipping_cents)}`] : []),
    ...(order.discount_cents > 0 ? [`Giảm giá: -${money(order.discount_cents)}`] : []),
    ...(order.tax_cents > 0 ? [`Thuế: ${money(order.tax_cents)}`] : []),
    `Tổng cộng: ${money(order.amount_total_cents)}`,
    ``,
    `Xem trong trang quản trị: ${adminUrl}`,
  ].join('\n');

  const html = emailShell({
    storeName,
    heading: `Đơn hàng mới #${order.id}`,
    subheading: `${money(order.amount_total_cents)} from ${escapeHtml(order.email ?? 'an unknown address')}`,
    body:
      emailLabel('Mã định danh đơn hàng') +
      `<p style="margin:0;font-size:14px;line-height:1.6;">Order #${order.id}<br><span style="font-family:monospace;">${escapeHtml(publicId)}</span></p>` +
      emailLabel('Giao đến') +
      `<p style="margin:0;font-size:14px;line-height:1.6;">${escapeHtml(shipText).replace(/\n/g, '<br>')}</p>` +
      emailItemsTable(
        items.map((it) => ({
          thumb: thumbCell(it.image_key, baseUrl, imageDelivery),
          name: it.name,
          quantity: it.quantity,
          amount: money(it.price_cents * it.quantity),
        })),
        totalRows(order, money),
      ) +
      emailButton(adminUrl, 'Xem trong trang quản trị'),
  });

  return {
    to,
    subject: `Đơn hàng mới #${order.id} tại ${storeName}${subjectPublicId}`,
    html,
    text,
  };
}

/** Build the "your order has shipped" email. `order.email` must be set. */
export function orderShippedEmail(
  order: Order,
  storeName: string,
  /** Tokenized guest link (allowlisted email position); null = omit the link. */
  guestOrderUrl?: string | null,
): EmailMessage {
  const cfg = getConfig();
  const num = orderReference(order.public_id, order.id, cfg.orderNumber);
  const url = trackingUrl(order.tracking_carrier, order.tracking_number);
  const orderUrl = guestOrderUrl ?? null;

  const text = [
    `Đơn hàng #${num} đã được gửi đi!`,
    ...(order.tracking_number
      ? [
          ``,
          `Đơn vị vận chuyển: ${carrierName(order.tracking_carrier)}`,
          `Mã vận đơn: ${order.tracking_number}`,
          ...(url ? [`Theo dõi: ${url}`] : []),
        ]
      : []),
    ...(orderUrl ? [``, `Xem đơn hàng: ${orderUrl}`] : []),
  ].join('\n');

  const trackingHtml = order.tracking_number
    ? emailLabel('Mã vận đơn') +
      `<p style="margin:0;font-size:14px;line-height:1.6;">
        ${escapeHtml(carrierName(order.tracking_carrier))}<br>
        ${
          url
            ? `<a href="${url}" style="color:${PALETTE.brand};font-weight:600;">${escapeHtml(order.tracking_number)}</a>`
            : escapeHtml(order.tracking_number)
        }
      </p>`
    : '';

  const html = emailShell({
    storeName,
    heading: 'Đơn hàng đang được vận chuyển',
    subheading: `Đơn hàng #${num} đã được gửi đi.`,
    body:
      trackingHtml +
      (url
        ? emailButton(url, 'Theo dõi kiện hàng')
        : orderUrl
          ? emailButton(orderUrl, 'Xem đơn hàng')
          : ''),
    footer: orderUrl && url ? `Chi tiết đơn hàng: <a href="${orderUrl}" style="color:${PALETTE.muted};">${orderUrl}</a>` : undefined,
  });

  return {
    to: order.email!,
    subject: `Đơn hàng #${num} tại ${storeName} đã được gửi đi`,
    html,
    text,
  };
}

/**
 * Refund notice. Sent once per newly recognised refund — the amount the total
 * just advanced by, not the cumulative total — so a partial refund followed by
 * another reads as two distinct amounts rather than one growing number.
 *
 * `refundedCents` is the running total, shown only when it differs from this
 * refund, i.e. when there was an earlier one.
 */
export function orderRefundedEmail(
  order: Order,
  refundCents: number,
  refundedCents: number,
  storeName: string,
  /** Tokenized guest link (allowlisted email position); null = omit the link. */
  guestOrderUrl?: string | null,
): EmailMessage {
  const cfg = getConfig();
  const num = orderReference(order.public_id, order.id, cfg.orderNumber);
  const orderUrl = guestOrderUrl ?? null;
  const full = refundedCents >= order.amount_total_cents;
  const remaining = Math.max(0, order.amount_total_cents - refundedCents);
  const method = order.payment_method;

  // How the money actually gets back differs per rail, and the honest answer is
  // "it depends on your bank" for cards. Saying nothing invites a support email.
  const timing =
    method === 'stripe' || method === null
      ? 'Tiền hoàn qua thẻ thường được ghi nhận trong 5–10 ngày làm việc, tùy ngân hàng.'
      : 'Tiền được hoàn qua phương thức thanh toán ban đầu.';

  // Prices in the ORDER's currency, not the store's current one — an order
  // placed before a currency change must still read back in what was charged.
  const money = (cents: number) => formatPrice(cents, order.currency);

  const priorLine =
    refundedCents > refundCents ? `Tổng tiền đã hoàn: ${money(refundedCents)}` : null;

  const text = [
    full ? `Đơn hàng #${num} đã được hoàn tiền.` : `Đã thực hiện hoàn tiền cho đơn hàng #${num}.`,
    ``,
    `Đã hoàn: ${money(refundCents)}`,
    ...(priorLine ? [priorLine] : []),
    ...(full ? [] : [`Còn thanh toán: ${money(remaining)}`]),
    ``,
    timing,
    ...(orderUrl ? [``, `Xem đơn hàng: ${orderUrl}`] : []),
  ].join('\n');

  const rows: TotalRow[] = [
    { label: 'Đã hoàn tiền', amount: money(refundCents), strong: true },
    ...(priorLine ? [{ label: 'Tổng đã hoàn', amount: money(refundedCents) }] : []),
    ...(full ? [] : [{ label: 'Còn thanh toán', amount: money(remaining) }]),
  ];

  const html = emailShell({
    storeName,
    heading: full ? 'Đơn hàng đã được hoàn tiền' : 'Khoản hoàn tiền đang được xử lý',
    subheading: `Đơn hàng #${num}`,
    body:
      emailLabel('Hoàn tiền') +
      `<table width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 16px;">${rows
        .map(
          (r) =>
            `<tr><td style="padding:4px 0;font-size:14px;color:${PALETTE.muted};">${escapeHtml(r.label)}</td>` +
            `<td align="right" style="padding:4px 0;font-size:14px;${r.strong ? 'font-weight:600;' : ''}">${escapeHtml(r.amount)}</td></tr>`,
        )
        .join('')}</table>` +
      `<p style="margin:0 0 16px;font-size:14px;line-height:1.6;color:${PALETTE.muted};">${escapeHtml(timing)}</p>` +
      (orderUrl ? emailButton(orderUrl, 'Xem đơn hàng') : ''),
  });

  return {
    to: order.email!,
    subject: full
      ? `Đơn hàng #${num} tại ${storeName} đã được hoàn tiền`
      : `Hoàn tiền một phần cho đơn hàng #${num} tại ${storeName}`,
    html,
    text,
  };
}
