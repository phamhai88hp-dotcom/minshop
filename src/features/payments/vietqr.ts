// Nguyệt Thư: bank-transfer QR (VietQR / NAPAS 247). Pure, no network: the QR
// payload is built here and drawn as SVG by `uqr` on the shop's own server, so
// no bank, no third-party QR site and no account number ever leaves the Worker
// except inside the page the shop chooses to show. Receipt of money is always
// confirmed by a person (Admin → order → "Đã nhận tiền"); nothing here marks
// an order paid.
//
// Payload format: EMVCo merchant-presented QR as published by NAPAS for
// VietQR (tag 38, GUID A000000727, service QRIBFTTA = transfer to account).

/** Banks shown in the picker. BIN = NAPAS bank code (api.vietqr.io/v2/banks, read 2026-12-18). */
export const BANKS: ReadonlyArray<{ bin: string; name: string }> = [
  { bin: '970436', name: 'Vietcombank' },
  { bin: '970415', name: 'VietinBank' },
  { bin: '970418', name: 'BIDV' },
  { bin: '970405', name: 'Agribank' },
  { bin: '970407', name: 'Techcombank' },
  { bin: '970422', name: 'MB Bank' },
  { bin: '970416', name: 'ACB' },
  { bin: '970432', name: 'VPBank' },
  { bin: '970423', name: 'TPBank' },
  { bin: '970403', name: 'Sacombank' },
  { bin: '970441', name: 'VIB' },
  { bin: '970443', name: 'SHB' },
  { bin: '970437', name: 'HDBank' },
  { bin: '970448', name: 'OCB' },
  { bin: '970426', name: 'MSB' },
  { bin: '970440', name: 'SeABank' },
  { bin: '970431', name: 'Eximbank' },
  { bin: '970449', name: 'LPBank' },
  { bin: '970428', name: 'Nam A Bank' },
  { bin: '970454', name: 'Bản Việt (VietCapital)' },
  { bin: '970409', name: 'Bắc Á' },
  { bin: '970412', name: 'PVcomBank' },
  { bin: '970425', name: 'ABBANK' },
  { bin: '970427', name: 'VietABank' },
  { bin: '970433', name: 'VietBank' },
  { bin: '970452', name: 'KienLongBank' },
  { bin: '970419', name: 'NCB' },
  { bin: '970430', name: 'PGBank' },
  { bin: '970438', name: 'BaoVietBank' },
  { bin: '970400', name: 'SaigonBank' },
  { bin: '970424', name: 'Shinhan Bank' },
  { bin: '963388', name: 'Timo' },
  { bin: '546034', name: 'Cake by VPBank' },
];

export function bankName(bin: string): string | null {
  return BANKS.find((b) => b.bin === bin)?.name ?? null;
}

export interface BankAccount { bin: string; account: string; holder: string }

/** Account numbers: digits only, 6–19 long (NAPAS field limit is 19). */
const ACCOUNT_RE = /^[0-9]{6,19}$/;

/** Holder name as banks print it: Latin capitals and spaces, no accents. */
export function normalizeHolder(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'D')
    .toUpperCase()
    .replace(/[^A-Z ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 50);
}

/** Check the Admin form. Errors are written for the shop owner, in Vietnamese. */
export function validateBank(input: { bin: unknown; account: unknown; holder: unknown }): { ok: BankAccount } | { error: string } {
  const bin = String(input.bin ?? '').trim();
  if (!bankName(bin)) return { error: 'Vui lòng chọn ngân hàng trong danh sách.' };
  const account = String(input.account ?? '').replace(/[\s.-]/g, '');
  if (!ACCOUNT_RE.test(account)) return { error: 'Số tài khoản chỉ gồm chữ số (6 đến 19 số). Kiểm tra lại trên app ngân hàng.' };
  const holder = normalizeHolder(String(input.holder ?? ''));
  if (holder.length < 3) return { error: 'Vui lòng nhập tên chủ tài khoản đúng như trên app ngân hàng.' };
  return { ok: { bin, account, holder } };
}

/** Stored as one JSON setting so the three parts always change together. */
export function parseBank(raw: string | null | undefined): BankAccount | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Partial<BankAccount>;
    const checked = validateBank({ bin: v.bin, account: v.account, holder: v.holder });
    return 'ok' in checked ? checked.ok : null;
  } catch {
    return null;
  }
}

/**
 * Transfer note the customer's bank app pre-fills: "NT <order code>".
 * ASCII letters/digits/spaces only, max 25 (several banks cut longer notes),
 * so the shop can match the money to the order by eye in the bank statement.
 */
export function transferNote(orderCode: string): string {
  const code = orderCode.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'D').toUpperCase().replace(/[^A-Z0-9]/g, '');
  return `NT ${code}`.slice(0, 25);
}

function tlv(id: string, value: string): string {
  if (value.length > 99) throw new Error(`vietqr field ${id} too long`);
  return id + String(value.length).padStart(2, '0') + value;
}

/** CRC-16/CCITT-FALSE (poly 0x1021, init 0xFFFF), as EMVCo requires. */
export function crc16(data: string): string {
  let crc = 0xffff;
  for (let i = 0; i < data.length; i++) {
    crc ^= data.charCodeAt(i) << 8;
    for (let b = 0; b < 8; b++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

/**
 * The string to encode in the QR. `amountVnd` must be a whole, positive number
 * of đồng; the note is fixed so the customer cannot pay "to the wrong order"
 * without editing it by hand.
 */
export function vietQrPayload(bank: BankAccount, amountVnd: number, note: string): string {
  if (!Number.isInteger(amountVnd) || amountVnd <= 0 || amountVnd > 9_999_999_999) throw new Error('vietqr amount');
  const merchant = tlv('00', 'A000000727') + tlv('01', tlv('00', bank.bin) + tlv('01', bank.account)) + tlv('02', 'QRIBFTTA');
  const body =
    tlv('00', '01') +
    tlv('01', '12') + // dynamic: one amount, one order
    tlv('38', merchant) +
    tlv('53', '704') + // VND
    tlv('54', String(amountVnd)) +
    tlv('58', 'VN') +
    tlv('62', tlv('08', note));
  const head = body + '6304';
  return head + crc16(head);
}
