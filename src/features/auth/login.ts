import type { D1Database } from '@cloudflare/workers-types';
import type { AdminCredential } from './admin';
import { OWNER_USERNAME } from './permissions';
import { signSession, signStaffSession } from './session';
import { normalizeUsername, verifyStaffLogin } from './staff';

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
