/**
 * Pure helpers for the Admin audit log (no D1, no `cloudflare:workers`) so the
 * redaction, diff and labelling rules are unit-tested. DB access lives in audit.ts.
 */

/** Field names never written to the log, whatever their value. */
const SECRET_RE = /pass|secret|token|key|cookie|turnstile|signature|credential|kek|cf-/i;
const MAX_VALUE = 300;
const MAX_FIELDS = 60;

export type Changes = Record<string, [unknown, unknown]>;

export function isSecretField(name: string): boolean {
  return SECRET_RE.test(name);
}

function clip(value: unknown): unknown {
  if (value === null || value === undefined) return null;
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  const s = String(value);
  return s.length > MAX_VALUE ? `${s.slice(0, MAX_VALUE)}…` : s;
}

/** Submitted form fields as {field: [null, value]}; files and secrets left out. */
export function submittedFields(entries: Iterable<[string, unknown]>): Changes {
  const out: Changes = {};
  let n = 0;
  for (const [name, value] of entries) {
    if (n >= MAX_FIELDS) break;
    if (name.startsWith('_') && name !== '_action') continue;
    if (isSecretField(name)) {
      out[name] = [null, '••• (ẩn)'];
      n++;
      continue;
    }
    if (typeof value === 'object' && value !== null && 'arrayBuffer' in value) {
      const file = value as { name?: string; size?: number };
      if (!file.size) continue;
      out[name] = [null, `[tệp ${file.name ?? ''} ${Math.round((file.size ?? 0) / 1024)} KB]`];
      n++;
      continue;
    }
    const prev = out[name]?.[1];
    // Repeated names (checkbox groups) are joined rather than overwritten.
    out[name] = [null, clip(prev === undefined ? value : `${prev}, ${value}`)];
    n++;
  }
  return out;
}

/** Columns not worth showing as a change. */
const NOISE = new Set(['updated_at', 'created_at', 'id', 'password_hash']);

/** Before/after of flattened snapshots: only fields whose value changed. */
export function diffSnapshots(before: Record<string, unknown>, after: Record<string, unknown>): Changes {
  const out: Changes = {};
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  for (const key of keys) {
    const leaf = key.split('.').pop() ?? key;
    if (NOISE.has(leaf) || isSecretField(leaf)) continue;
    const a = before[key] ?? null;
    const b = after[key] ?? null;
    if (JSON.stringify(a) !== JSON.stringify(b)) out[key] = [clip(a), clip(b)];
  }
  return out;
}

/** `{table: row|null}` → `{"table.column": value}`. */
export function flatten(snap: Record<string, Record<string, unknown> | null>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [table, row] of Object.entries(snap)) {
    if (!row) continue;
    for (const [col, value] of Object.entries(row)) out[`${table}.${col}`] = value;
  }
  return out;
}

const AREA_LABELS: Array<[RegExp, string]> = [
  [/^\/api\/admin\/products\/[^/]+\/images/, 'Ảnh sản phẩm'],
  [/^\/api\/admin\/products\/[^/]+/, 'Sửa sản phẩm'],
  [/^\/api\/admin\/products$/, 'Tạo sản phẩm'],
  [/^\/api\/admin\/product-profile/, 'Hồ sơ SKU'],
  [/^\/api\/admin\/categories\/[^/]+/, 'Sửa danh mục'],
  [/^\/api\/admin\/categories$/, 'Tạo danh mục'],
  [/^\/api\/admin\/inventory/, 'Kho'],
  [/^\/api\/admin\/media/, 'Thư viện ảnh'],
  [/^\/api\/admin\/nt-media/, 'Nạp ảnh gốc'],
  [/^\/api\/admin\/nt-content/, 'Mô tả & bài đăng'],
  [/^\/api\/admin\/orders/, 'Đơn hàng'],
  [/^\/api\/admin\/refunds/, 'Hoàn tiền'],
  [/^\/api\/admin\/pages\/[^/]+/, 'Sửa trang nội dung'],
  [/^\/api\/admin\/pages$/, 'Tạo trang nội dung'],
  [/^\/api\/admin\/navigation/, 'Menu điều hướng'],
  [/^\/api\/admin\/email/, 'Thử email'],
  [/^\/api\/admin\/search/, 'Lập chỉ mục tìm kiếm'],
  [/^\/admin\/settings/, 'Cài đặt'],
  [/^\/admin\/shipping/, 'Vận chuyển'],
  [/^\/admin\/users/, 'Nhân viên'],
  [/^\/admin\/account/, 'Đổi mật khẩu'],
  [/^\/admin\/setup/, 'Thiết lập ban đầu'],
];

export function actionLabel(path: string, formAction: string | null): string {
  const base = AREA_LABELS.find(([re]) => re.test(path))?.[1] ?? path;
  return formAction ? `${base} · ${formAction}` : base;
}

/** Requests worth logging: mutations under the Admin, minus no-op previews/logins. */
export function shouldAudit(method: string, path: string): boolean {
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return false;
  if (path === '/admin/login' || path === '/api/admin/pages/preview') return false;
  return path.startsWith('/admin/') || path.startsWith('/api/admin/');
}

const FIELD_LABELS: Record<string, string> = {
  'products.name': 'Tên sản phẩm',
  'products.slug': 'Đường dẫn',
  'products.price_cents': 'Giá bán',
  'products.stock': 'Tồn kho',
  'products.active': 'Đang bán',
  'products.description': 'Mô tả',
  'products.weight_grams': 'Khối lượng (g)',
  'products.requires_shipping': 'Cần giao hàng',
  'products.variant_label': 'Nhóm biến thể',
  'variants.list': 'Biến thể (giá / tồn)',
  'categories.list': 'Danh mục',
  'categories.name': 'Tên danh mục',
  'categories.slug': 'Đường dẫn',
  'categories.parent_id': 'Danh mục cha',
  'sku.sku': 'Mã SKU',
  'profile.technique': 'Kỹ thuật',
  'profile.height_mm': 'Chiều cao (mm)',
  'profile.mouth_mm': 'Đường kính miệng (mm)',
  'profile.body_mm': 'Đường kính thân (mm)',
  'profile.glaze': 'Màu men',
  'profile.supplier': 'Nguồn nhập',
  'profile.cost_vnd': 'Giá vốn',
  'profile.verified': 'Đã kiểm thông số',
  'profile.notes': 'Ghi chú nội bộ',
  'stock.available': 'Tồn khả dụng',
  'pages.title': 'Tiêu đề',
  'pages.slug': 'Đường dẫn',
  'pages.published': 'Đã đăng',
  'pages.layout': 'Bố cục',
  'pages.body_markdown': 'Nội dung',
  'orders.status': 'Trạng thái đơn',
  'orders.fulfillment_status': 'Trạng thái giao',
  'orders.tracking_number': 'Mã vận đơn',
  'user.username': 'Tên đăng nhập',
  'user.display_name': 'Tên hiển thị',
  'user.permissions': 'Quyền',
  'user.active': 'Cho phép đăng nhập',
  _action: 'Thao tác',
  username: 'Tên đăng nhập',
  display_name: 'Tên hiển thị',
  password: 'Mật khẩu',
  perm: 'Quyền',
  // Plain form field names (logged as typed in the form).
  name: 'Tên',
  description: 'Mô tả',
  price: 'Giá',
  stock: 'Tồn kho',
  sku: 'Mã SKU',
  sku_category: 'Danh mục chính',
  category: 'Danh mục',
  weight: 'Khối lượng',
  active: 'Đang bán',
  slug: 'Đường dẫn',
  title: 'Tiêu đề',
  body: 'Nội dung',
  published: 'Đã đăng',
  item: 'Sản phẩm',
  operation: 'Loại phiếu',
  qty: 'Số lượng',
  note: 'Ghi chú',
  reference: 'Mã chứng từ',
  channel: 'Kênh',
  status: 'Trạng thái',
};

export function fieldLabel(field: string): string {
  return FIELD_LABELS[field] ?? field;
}
