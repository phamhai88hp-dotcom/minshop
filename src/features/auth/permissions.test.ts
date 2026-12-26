import { describe, expect, it } from 'vitest';
import {
  allowed,
  ownerUser,
  parsePermissions,
  routeNeed,
  serializePermissions,
  type AdminUser,
  type Permission,
} from './permissions';

const staff = (...perms: Permission[]): AdminUser => ({
  id: 7,
  username: 'lan',
  name: 'Lan',
  owner: false,
  permissions: new Set(perms),
});

describe('permissions', () => {
  it('round-trips and drops unknown keys', () => {
    const set = parsePermissions('orders, bogus,products,,orders');
    expect([...set].sort()).toEqual(['orders', 'products']);
    expect(serializePermissions(set)).toBe('products,orders');
  });

  it('owner may open everything, including unmapped and owner-only paths', () => {
    for (const p of ['/admin/setup', '/admin/audit', '/admin/new-thing', '/api/admin/whatever']) {
      expect(allowed(ownerUser(), routeNeed(p, 'POST'))).toBe(true);
    }
  });

  it('staff: every signed-in account gets dashboard/logout/account', () => {
    for (const p of ['/admin', '/admin/', '/admin/logout', '/admin/account', '/admin/inventory', '/api/admin/inventory']) {
      expect(allowed(staff(), routeNeed(p, 'GET'))).toBe(true);
    }
  });

  it('unmapped and owner-only paths are closed to staff (fail closed)', () => {
    const all = staff('products', 'cost', 'inventory', 'media', 'orders', 'content', 'settings', 'users');
    // /admin/thanh-toan: the account customers pay into — owner only, even for a staff member with every box ticked.
    for (const p of ['/admin/setup', '/admin/audit', '/admin/thanh-toan', '/admin/brand-new', '/api/admin/brand-new']) {
      expect(allowed(all, routeNeed(p, 'POST'))).toBe(false);
      expect(allowed(all, routeNeed(p, 'GET'))).toBe(false);
    }
  });

  it.each([
    ['/admin/products/prod_abc/edit', 'products'],
    ['/api/admin/products/prod_abc/images', 'products'],
    ['/admin/categories/new', 'products'],
    ['/api/admin/product-profile', 'products'],
    ['/api/admin/inventory-count', 'inventory'],
    ['/admin/media-intake', 'media'],
    ['/api/admin/nt-media/connect', 'media'],
    ['/admin/content-drafts', 'products'],
    ['/admin/video', 'media'],
    ['/api/admin/nt-video/create', 'media'],
    ['/api/admin/nt-video/file', 'media'],
    ['/api/admin/nt-content/approve', 'products'],
    ['/api/admin/qa/cleanup', 'products'],
    ['/api/admin/media/med_x', 'media'],
    ['/admin/orders/export.csv', 'orders'],
    ['/api/admin/refunds', 'orders'],
    ['/admin/customers/a@b.c', 'orders'],
    ['/admin/pages/page_x/edit', 'content'],
    ['/api/admin/navigation', 'content'],
    ['/admin/settings', 'settings'],
    ['/admin/shipping', 'settings'],
    ['/api/admin/email/test', 'settings'],
    ['/admin/users', 'users'],
  ] as const)('%s needs %s', (path, perm) => {
    expect(allowed(staff(perm), routeNeed(path, 'POST'))).toBe(true);
    const others = (['products', 'inventory', 'media', 'orders', 'content', 'settings', 'users'] as Permission[]).filter((p) => p !== perm);
    expect(allowed(staff(...others, 'cost'), routeNeed(path, 'POST'))).toBe(false);
  });

  it('prefix match is segment-aware', () => {
    expect(routeNeed('/admin/productsx', 'GET')).toBe('owner');
  });

  it('media library API is shared by editors for browse/upload only', () => {
    expect(allowed(staff('products'), routeNeed('/api/admin/media', 'GET'))).toBe(true);
    expect(allowed(staff('content'), routeNeed('/api/admin/media', 'POST'))).toBe(true);
    expect(allowed(staff('orders'), routeNeed('/api/admin/media', 'POST'))).toBe(false);
    expect(allowed(staff('products'), routeNeed('/api/admin/media/med_1', 'POST'))).toBe(false);
  });
});
