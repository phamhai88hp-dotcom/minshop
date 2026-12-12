import type { D1Database } from '@cloudflare/workers-types';
import { hashPassword, verifyPassword } from './password';
import {
  OWNER_USERNAME,
  parsePermissions,
  serializePermissions,
  type AdminUser,
  type Permission,
} from './permissions';

/** admin_users row without the hash — what the Nhân viên page shows. */
export interface StaffRow {
  id: number;
  username: string;
  display_name: string;
  permissions: string;
  active: number;
  created_at: string;
  updated_at: string;
}

interface StaffAuthRow extends StaffRow {
  password_hash: string;
}

const COLUMNS = 'id, username, display_name, permissions, active, created_at, updated_at';

export const USERNAME_RE = /^[a-z0-9][a-z0-9._-]{1,31}$/;
export const MIN_PASSWORD = 8;

export function normalizeUsername(raw: unknown): string {
  return String(raw ?? '').trim().toLowerCase();
}

/** Validation for a new or renamed account; returns a Vietnamese error or null. */
export function usernameError(username: string): string | null {
  if (!USERNAME_RE.test(username)) {
    return 'Tên đăng nhập 2–32 ký tự: chữ thường không dấu, số, dấu chấm, gạch ngang hoặc gạch dưới.';
  }
  if (username === OWNER_USERNAME) return 'Tên "admin" dành cho chủ cửa hàng.';
  return null;
}

export function passwordError(password: string): string | null {
  return password.length >= MIN_PASSWORD && password.length <= 200
    ? null
    : `Mật khẩu cần ít nhất ${MIN_PASSWORD} ký tự.`;
}

export function toAdminUser(row: StaffRow): AdminUser {
  return {
    id: row.id,
    username: row.username,
    name: row.display_name || row.username,
    owner: false,
    permissions: parsePermissions(row.permissions),
  };
}

export async function listStaff(db: D1Database): Promise<StaffRow[]> {
  const { results } = await db
    .prepare(`SELECT ${COLUMNS} FROM admin_users ORDER BY active DESC, username`)
    .all<StaffRow>();
  return results ?? [];
}

export function getStaff(db: D1Database, id: number): Promise<StaffRow | null> {
  return db.prepare(`SELECT ${COLUMNS} FROM admin_users WHERE id = ?`).bind(id).first<StaffRow>();
}

/** Row + hash, for session checks. Active accounts only. */
export function getActiveStaffAuth(db: D1Database, id: number): Promise<StaffAuthRow | null> {
  return db
    .prepare(`SELECT ${COLUMNS}, password_hash FROM admin_users WHERE id = ? AND active = 1`)
    .bind(id)
    .first<StaffAuthRow>();
}

/** Password login for a staff account. Null on unknown user, inactive, or wrong password. */
export async function verifyStaffLogin(
  db: D1Database,
  username: string,
  password: string,
): Promise<StaffAuthRow | null> {
  const row = await db
    .prepare(`SELECT ${COLUMNS}, password_hash FROM admin_users WHERE username = ? AND active = 1`)
    .bind(username)
    .first<StaffAuthRow>();
  if (!row) {
    // Spend the same PBKDF2 time so a wrong username isn't distinguishable by timing.
    await hashPassword(password);
    return null;
  }
  return (await verifyPassword(password, row.password_hash)) ? row : null;
}

export async function createStaff(
  db: D1Database,
  input: { username: string; displayName: string; password: string; permissions: Iterable<Permission> },
): Promise<number> {
  const hash = await hashPassword(input.password);
  const row = await db
    .prepare(
      'INSERT INTO admin_users (username, display_name, password_hash, permissions) VALUES (?, ?, ?, ?) RETURNING id',
    )
    .bind(input.username, input.displayName, hash, serializePermissions(input.permissions))
    .first<{ id: number }>();
  return Number(row?.id);
}

export async function updateStaff(
  db: D1Database,
  id: number,
  input: { displayName: string; permissions: Iterable<Permission>; active: boolean },
): Promise<void> {
  await db
    .prepare(
      "UPDATE admin_users SET display_name = ?, permissions = ?, active = ?, updated_at = datetime('now') WHERE id = ?",
    )
    .bind(input.displayName, serializePermissions(input.permissions), input.active ? 1 : 0, id)
    .run();
}

/** Changing the hash also invalidates that user's sessions (see signStaffSession). */
export async function setStaffPassword(db: D1Database, id: number, password: string): Promise<void> {
  await db
    .prepare("UPDATE admin_users SET password_hash = ?, updated_at = datetime('now') WHERE id = ?")
    .bind(await hashPassword(password), id)
    .run();
}
