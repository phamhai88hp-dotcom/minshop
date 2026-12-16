import { describe, expect, it } from 'vitest';
import { canManage, ownerUser, parsePermissions, type AdminUser } from './permissions';
import { loginKey, sessionSig } from './sessionGuard';
import { containsPattern, D1_LIKE_MAX_BYTES } from '../products/filter';

const staff = (perms: string): AdminUser => ({ id: 5, username: 'nv', name: 'nv', owner: false, permissions: parsePermissions(perms) });

describe('canManage (security review 2026-12-15)', () => {
  it('owner manages everyone', () => {
    expect(canManage(ownerUser(), parsePermissions('cost,settings,users'))).toBe(true);
  });
  it('a users-manager cannot touch an account holding an area they lack', () => {
    expect(canManage(staff('users'), parsePermissions('products,cost'))).toBe(false);
    expect(canManage(staff('users,products'), parsePermissions('products,cost'))).toBe(false);
  });
  it('a users-manager can manage accounts within their own areas', () => {
    expect(canManage(staff('users,products'), parsePermissions('products'))).toBe(true);
    expect(canManage(staff('users'), parsePermissions(''))).toBe(true);
  });
  it('no users area → manages nobody', () => {
    expect(canManage(staff('products'), parsePermissions(''))).toBe(false);
    expect(canManage(undefined, parsePermissions(''))).toBe(false);
  });
});

describe('containsPattern keeps LIKE within D1 50 bytes', () => {
  const bytes = (s: string) => new TextEncoder().encode(s).length;
  it('short terms unchanged', () => {
    expect(containsPattern('bình')).toBe('%bình%');
  });
  it('long Vietnamese and SQL-looking terms are cut on whole characters', () => {
    for (const t of ["' UNION SELECT password_hash,1,1 FROM admin_users--", 'bình gốm men rạn cổ điển vuốt tay đắp nổi hoa sen', '%%%%%%%%%%%%%%%%%%%%%%%%%%%%%%%%%%%%%%']) {
      const p = containsPattern(t);
      expect(bytes(p)).toBeLessThanOrEqual(D1_LIKE_MAX_BYTES);
      expect(p.startsWith('%') && p.endsWith('%')).toBe(true);
      expect(p).not.toContain('�');
    }
  });
  it('escapes wildcards', () => {
    expect(containsPattern('50%_off')).toBe('%50\\%\\_off%');
  });
});

describe('session/login guard helpers', () => {
  it('sessionSig takes the 64-hex signature only', () => {
    expect(sessionSig('v1.1.abc.' + 'a'.repeat(64))).toBe('a'.repeat(64));
    expect(sessionSig('v1.1.abc.xyz')).toBeNull();
    expect(sessionSig(null)).toBeNull();
  });
  it('blank and "admin" share the owner counter; staff names are normalized', () => {
    expect(loginKey('')).toBe('admin');
    expect(loginKey(' Admin ')).toBe('admin');
    expect(loginKey('Lan')).toBe('lan');
  });
});
