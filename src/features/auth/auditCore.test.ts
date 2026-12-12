import { describe, expect, it } from 'vitest';
import { actionLabel, diffSnapshots, flatten, shouldAudit, submittedFields } from './auditCore';

describe('audit core', () => {
  it('redacts secrets and skips empty files', () => {
    const out = submittedFields([
      ['name', 'Bình gốm'],
      ['password', 'hunter22'],
      ['stripe_secret_key', 'sk_live_x'],
      ['_admin', '1'],
      ['_action', 'fulfill'],
      ['perm', 'orders'],
      ['perm', 'products'],
      ['image', new File([], '')],
    ]);
    expect(out.name).toEqual([null, 'Bình gốm']);
    expect(out.password).toEqual([null, '••• (ẩn)']);
    expect(out.stripe_secret_key).toEqual([null, '••• (ẩn)']);
    expect(out._admin).toBeUndefined();
    expect(out._action).toEqual([null, 'fulfill']);
    expect(out.perm).toEqual([null, 'orders, products']);
    expect(out.image).toBeUndefined();
    expect(JSON.stringify(out)).not.toContain('hunter22');
  });

  it('diffs only changed, non-noise fields', () => {
    const before = flatten({ products: { name: 'A', price_cents: 100, updated_at: 'x' }, profile: null });
    const after = flatten({ products: { name: 'A', price_cents: 120, updated_at: 'y' }, profile: { cost_vnd: 50 } });
    expect(diffSnapshots(before, after)).toEqual({
      'products.price_cents': [100, 120],
      'profile.cost_vnd': [null, 50],
    });
  });

  it('labels actions and picks mutations only', () => {
    expect(actionLabel('/api/admin/products/prod_1', null)).toBe('Sửa sản phẩm');
    expect(actionLabel('/api/admin/products', null)).toBe('Tạo sản phẩm');
    expect(actionLabel('/api/admin/orders/ord_1', 'fulfill')).toBe('Đơn hàng · fulfill');
    expect(shouldAudit('GET', '/admin/products')).toBe(false);
    expect(shouldAudit('POST', '/api/admin/pages/preview')).toBe(false);
    expect(shouldAudit('POST', '/admin/settings')).toBe(true);
    expect(shouldAudit('POST', '/cart')).toBe(false);
  });
});
