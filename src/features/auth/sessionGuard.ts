import type { D1Database } from '@cloudflare/workers-types';
import { OWNER_USERNAME } from './permissions';
import { normalizeUsername } from './staff';

/**
 * Server-side checks the signed (stateless) session cookie can't do alone.
 * Security review 2026-12-15. Both tables come from migration 0053; while it is
 * missing every check here passes, so a deploy order mistake can't lock anyone out.
 */

/** The part of a session token that identifies it: its HMAC signature. */
export function sessionSig(token: string | null | undefined): string | null {
  if (!token) return null;
  const sig = token.slice(token.lastIndexOf('.') + 1);
  return /^[0-9a-f]{64}$/.test(sig) ? sig : null;
}

function sessionExp(token: string): number {
  return Number(token.split('.')[1]) || 0;
}

export async function isRevoked(db: D1Database, token: string | null | undefined): Promise<boolean> {
  const sig = sessionSig(token);
  if (!sig) return false;
  try {
    return !!(await db.prepare('SELECT 1 FROM admin_revoked_sessions WHERE sig = ?').bind(sig).first());
  } catch {
    return false;
  }
}

/** "Đăng xuất": this exact token stops working everywhere, even if it was copied. */
export async function revokeSession(db: D1Database, token: string | null | undefined, nowSeconds: number): Promise<void> {
  const sig = sessionSig(token);
  if (!sig || !token) return;
  try {
    await db.batch([
      db.prepare('INSERT OR IGNORE INTO admin_revoked_sessions(sig, exp) VALUES(?, ?)').bind(sig, sessionExp(token)),
      db.prepare('DELETE FROM admin_revoked_sessions WHERE exp < ?').bind(Math.floor(nowSeconds)),
    ]);
  } catch (error) {
    console.error(JSON.stringify({ event: 'admin_logout_revoke_failed', message: error instanceof Error ? error.message : String(error) }));
  }
}

export const LOGIN_MAX_FAILS = 10;
export const LOGIN_WINDOW_SECONDS = 15 * 60;
export const LOGIN_LOCK_SECONDS = 15 * 60;

/** Counter key: the owner's blank/"admin" share one; staff by normalized name. */
export function loginKey(rawUsername: unknown): string {
  const u = normalizeUsername(rawUsername);
  return (u === '' ? OWNER_USERNAME : u).slice(0, 64);
}

export async function loginLocked(db: D1Database, key: string, nowSeconds: number): Promise<boolean> {
  try {
    const row = await db.prepare('SELECT locked_until FROM admin_login_guard WHERE username = ?').bind(key).first<{ locked_until: number }>();
    return !!row && row.locked_until > Math.floor(nowSeconds);
  } catch {
    return false;
  }
}

/** One wrong password. The 10th inside 15 minutes locks the name for 15 minutes. */
export async function recordLoginFailure(db: D1Database, key: string, nowSeconds: number): Promise<void> {
  // ?2 = now, ?3 = window, ?4 = max fails, ?5 = lock length (all bound, no string SQL).
  // Unqualified columns in DO UPDATE are the row's OLD values.
  try {
    await db.prepare(
      `INSERT INTO admin_login_guard(username, fails, window_start, locked_until) VALUES(?1, 1, ?2, 0)
       ON CONFLICT(username) DO UPDATE SET
         fails = CASE WHEN window_start <= ?2 - ?3 THEN 1 ELSE fails + 1 END,
         window_start = CASE WHEN window_start <= ?2 - ?3 THEN ?2 ELSE window_start END,
         locked_until = CASE WHEN (CASE WHEN window_start <= ?2 - ?3 THEN 1 ELSE fails + 1 END) >= ?4
                             THEN ?2 + ?5 ELSE locked_until END`,
    ).bind(key, Math.floor(nowSeconds), LOGIN_WINDOW_SECONDS, LOGIN_MAX_FAILS, LOGIN_LOCK_SECONDS).run();
  } catch {
    // Table not migrated yet: the per-IP edge limiter still applies.
  }
}

export async function clearLoginFailures(db: D1Database, key: string): Promise<void> {
  try {
    await db.prepare('DELETE FROM admin_login_guard WHERE username = ?').bind(key).run();
  } catch {
    /* see recordLoginFailure */
  }
}
