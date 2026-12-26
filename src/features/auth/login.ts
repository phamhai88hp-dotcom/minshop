import type { D1Database } from '@cloudflare/workers-types';
import type { AdminCredential } from './admin';
import { OWNER_USERNAME } from './permissions';
import { signSession, signStaffSession } from './session';
import { normalizeUsername, verifyStaffLogin } from './staff';
import { clearLoginFailures, loginKey, loginLocked, recordLoginFailure } from './sessionGuard';

export const ADMIN_SESSION_TTL = 7 * 24 * 3600; // 7 days

/**
 * Admin password login shared by /login and /admin/login.
 * Empty username or "admin" = store owner (setup-wizard password, v1 session);
 * anything else = a staff account from admin_users (v2 session).
 * Returns the session token, or null on any failure (one generic message, so the
 * form doesn't reveal which usernames exist).
 */
export async function adminLogin(
  db: D1Database,
  cred: AdminCredential,
  signingKey: string,
  rawUsername: unknown,
  password: string,
  nowSeconds: number,
): Promise<string | null> {
  const username = normalizeUsername(rawUsername);
  if (username === '' || username === OWNER_USERNAME) {
    if (!(await cred.verify(password))) return null;
    return signSession(signingKey, cred.tagSource, ADMIN_SESSION_TTL, nowSeconds);
  }
  let row = null;
  try {
    row = await verifyStaffLogin(db, username, password);
  } catch {
    row = null; // admin_users not migrated yet
  }
  if (!row) return null;
  return signStaffSession(signingKey, row.id, row.password_hash, ADMIN_SESSION_TTL, nowSeconds);
}

export type GuardedLogin = { token: string } | { error: 'invalid' | 'locked' };

/**
 * adminLogin plus the per-account wrong-password lock (sessionGuard.ts). A locked
 * name is refused without checking the password, so guesses during the lock
 * prove nothing. Existing sessions are untouched by a lock.
 */
export async function guardedAdminLogin(
  db: D1Database,
  cred: AdminCredential,
  signingKey: string,
  rawUsername: unknown,
  password: string,
  nowSeconds: number,
): Promise<GuardedLogin> {
  const key = loginKey(rawUsername);
  if (await loginLocked(db, key, nowSeconds)) return { error: 'locked' };
  const token = await adminLogin(db, cred, signingKey, rawUsername, password, nowSeconds);
  if (!token) {
    await recordLoginFailure(db, key, nowSeconds);
    return { error: 'invalid' };
  }
  await clearLoginFailures(db, key);
  return { token };
}

export const LOGIN_ERRORS: Record<'invalid' | 'locked', string> = {
  invalid: 'Tên đăng nhập hoặc mật khẩu không đúng.',
  locked: 'Tài khoản này bị tạm khoá 15 phút vì nhập sai mật khẩu nhiều lần. Các máy đang đăng nhập sẵn vẫn dùng bình thường.',
};
