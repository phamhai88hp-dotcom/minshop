/**
 * Admin permission areas. One checkbox per area on Admin → Nhân viên; holding an
 * area means full view + edit of it (Hải, 2026-12-12: "xem được là sửa được").
 * The store owner (setup-wizard password) always holds every area.
 *
 * Pure: no `cloudflare:workers` import, so the route map is unit-testable.
 */
export const PERMISSIONS = [
  { key: 'products', label: 'Sản phẩm & danh mục', hint: 'Tạo/sửa sản phẩm, giá bán, danh mục, hồ sơ SKU' },
  { key: 'cost', label: 'Giá vốn & nguồn nhập', hint: 'Xem và sửa giá vốn, nguồn nhập trong hồ sơ SKU' },
  { key: 'inventory', label: 'Kho', hint: 'Kiểm kê tồn kho (ai cũng ghi được phiếu xuất/nhập)' },
  { key: 'media', label: 'Ảnh', hint: 'Thư viện ảnh, nạp ảnh gốc từ Google Drive' },
  { key: 'orders', label: 'Đơn hàng & khách hàng', hint: 'Đơn, giao hàng, hoàn tiền, xuất CSV, doanh thu' },
  { key: 'content', label: 'Bài viết & menu', hint: 'Trang nội dung, menu điều hướng' },
  { key: 'settings', label: 'Cài đặt cửa hàng', hint: 'Cài đặt, vận chuyển, thanh toán, email' },
  { key: 'users', label: 'Quản lý nhân viên', hint: 'Tạo tài khoản, đặt mật khẩu, tích quyền' },
] as const;

export type Permission = (typeof PERMISSIONS)[number]['key'];
export const ALL_PERMISSIONS: readonly Permission[] = PERMISSIONS.map((p) => p.key);

export function isPermission(value: string): value is Permission {
  return (ALL_PERMISSIONS as readonly string[]).includes(value);
}

/** Stored form: comma-separated keys. Unknown keys are dropped (fail closed). */
export function parsePermissions(raw: string | null | undefined): Set<Permission> {
  const out = new Set<Permission>();
  for (const part of String(raw ?? '').split(',')) {
    const key = part.trim();
    if (isPermission(key)) out.add(key);
  }
  return out;
}

export function serializePermissions(perms: Iterable<Permission>): string {
  const set = new Set(perms);
  return ALL_PERMISSIONS.filter((p) => set.has(p)).join(',');
}

/** Who is signed in to the Admin for this request (set by src/middleware.ts). */
export interface AdminUser {
  /** 0 = store owner; otherwise admin_users.id. */
  id: number;
  username: string;
  name: string;
  owner: boolean;
  permissions: Set<Permission>;
}

export const OWNER_USERNAME = 'admin';

export function ownerUser(name = 'Chủ cửa hàng'): AdminUser {
  return { id: 0, username: OWNER_USERNAME, name, owner: true, permissions: new Set(ALL_PERMISSIONS) };
}

export function can(user: AdminUser | undefined, perm: Permission): boolean {
  if (!user) return false;
  return user.owner || user.permissions.has(perm);
}

/**
 * What a route needs:
 *   'any'   → every signed-in user (dashboard, logout, own password)
 *   'owner' → store owner only (setup wizard, audit log, anything unmapped)
 *   Permission[] → holding ANY of them is enough
 * Unmapped Admin paths fall to 'owner' so a new page is never open to staff by
 * accident.
 */
export type RouteNeed = 'any' | 'owner' | Permission[];

const EXACT: Record<string, RouteNeed> = {
  '/admin': 'any',
  '/admin/': 'any',
  '/admin/logout': 'any',
  '/admin/login': 'any',
  '/admin/account': 'any',
  '/admin/setup': 'owner',
  '/admin/audit': 'owner',
  '/admin/media-intake': ['media'],
  // AI drafts write the product description, so they sit with products.
  '/admin/content-drafts': ['products'],
  // Xuất/Nhập slips: every signed-in user (Hải 2026-12-18). The page hides the
  // physical count from users without 'inventory'; its API stays guarded below.
  '/admin/inventory': 'any',
  '/api/admin/inventory': 'any',
  // Báo cáo: sales need 'orders', stock needs 'inventory'/'products'; cost figures need 'cost' (checked in the page).
  '/admin/bao-cao': ['orders', 'inventory', 'products'],
  // Tính giá bán: the minimum price gives the cost away, so 'cost' only.
  '/admin/tinh-gia': ['cost'],
  '/api/admin/inventory-count': ['inventory'],
  '/admin/product-profiles': ['products'],
  '/api/admin/product-profile': ['products'],
  '/admin/navigation': ['content'],
  '/api/admin/navigation': ['content'],
  '/api/admin/refunds': ['orders'],
  '/admin/settings': ['settings'],
  '/admin/shipping': ['settings'],
};

// Segment prefixes: '/admin/products' covers '/admin/products/x/edit' but not
// '/admin/productsfoo'.
const PREFIX: Array<[string, RouteNeed]> = [
  ['/admin/users', ['users']],
  ['/admin/products', ['products']],
  ['/api/admin/products', ['products']],
  ['/admin/categories', ['products']],
  // Catalogue & báo giá: read-only print views of products (no cost shown).
  ['/admin/in', ['products']],
  ['/api/admin/categories', ['products']],
  // Reindex is a Settings button, but it only rebuilds the product search index.
  ['/api/admin/search', ['settings', 'products']],
  ['/admin/media', ['media']],
  ['/api/admin/nt-media', ['media']],
  ['/api/admin/nt-content', ['products']],
  // Product videos: built from the photo library, so they sit with the Ảnh area.
  ['/admin/video', ['media']],
  ['/api/admin/nt-video', ['media']],
  // End-to-end check data (QA-marked hidden products only).
  ['/api/admin/qa', ['products']],
  ['/admin/orders', ['orders']],
  ['/api/admin/orders', ['orders']],
  ['/admin/customers', ['orders']],
  ['/admin/pages', ['content']],
  ['/api/admin/pages', ['content']],
  ['/api/admin/email', ['settings']],
];

export function routeNeed(pathname: string, method: string): RouteNeed {
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, '') || '/' : pathname;
  if (path in EXACT) return EXACT[path];
  // The media library API also feeds the image pickers on the product, page and
  // settings editors, so it is shared: browsing/uploading needs any of them;
  // deleting or editing a library item (media/[id]) needs the Ảnh area.
  if (path === '/api/admin/media') {
    return method === 'GET' || method === 'HEAD' || method === 'POST'
      ? ['media', 'products', 'content', 'settings']
      : ['media'];
  }
  if (path.startsWith('/api/admin/media/')) return ['media'];
  for (const [prefix, need] of PREFIX) {
    if (path === prefix || path.startsWith(prefix + '/')) return need;
  }
  return 'owner';
}

export function allowed(user: AdminUser | undefined, need: RouteNeed): boolean {
  if (!user) return false;
  if (user.owner) return true;
  if (need === 'any') return true;
  if (need === 'owner') return false;
  return need.some((p) => user.permissions.has(p));
}

/**
 * Whether `me` may reset the password of, lock, or edit another staff account
 * holding `target`. A non-owner manager may only touch accounts whose areas are
 * all areas they hold themselves; otherwise "Quản lý nhân viên" could reset the
 * password of someone with Giá vốn/Cài đặt and sign in as them (security review
 * 2026-12-15).
 */
export function canManage(me: AdminUser | undefined, target: Iterable<Permission>): boolean {
  if (!me) return false;
  if (me.owner) return true;
  if (!me.permissions.has('users')) return false;
  for (const p of target) if (!me.permissions.has(p)) return false;
  return true;
}

/** Form fields only the `cost` area may submit (src/features/products/profile.ts). */
export const COST_FIELDS = ['cost_vnd', 'supplier'] as const;
