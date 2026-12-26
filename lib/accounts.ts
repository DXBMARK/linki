// Who may sign in. Everyone has full access. The administrator's record is also protected inside the database itself.
import { createHash, randomBytes, randomUUID } from "node:crypto";
import type Database from "better-sqlite3";

import type { AccountRole } from "./account-roles.ts";

/** Run with the other migrations. The database refuses to delete, rename or demote an administrator, whoever asks. */
export const ACCOUNT_MIGRATIONS = [
  "ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'owner' CHECK(role IN ('admin', 'owner'))",
  `CREATE TABLE IF NOT EXISTS account_links (
    id TEXT PRIMARY KEY,
    role TEXT NOT NULL CHECK(role IN ('admin', 'owner')),
    token_hash TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    expires_at TEXT NOT NULL,
    used_at TEXT,
    user_id TEXT
  )`,
  // Counts up whenever everybody who is signed in with this account has to sign in again (lib/session.ts).
  "ALTER TABLE users ADD COLUMN session_version INTEGER NOT NULL DEFAULT 1",
  `CREATE TRIGGER IF NOT EXISTS admin_cannot_be_deleted BEFORE DELETE ON users WHEN OLD.role = 'admin'
    BEGIN SELECT RAISE(ABORT, 'The administrator account is protected'); END`,
  `CREATE TRIGGER IF NOT EXISTS admin_cannot_be_changed BEFORE UPDATE OF id, email, role ON users
    WHEN OLD.role = 'admin' AND (NEW.id IS NOT OLD.id OR NEW.email IS NOT OLD.email OR NEW.role IS NOT OLD.role)
    BEGIN SELECT RAISE(ABORT, 'The administrator account is protected'); END`,
  `CREATE TRIGGER IF NOT EXISTS admin_needs_a_link BEFORE INSERT ON users
    WHEN NEW.role = 'admin' AND NOT EXISTS (SELECT 1 FROM account_links WHERE role = 'admin' AND user_id = NEW.id AND used_at IS NOT NULL)
    BEGIN SELECT RAISE(ABORT, 'An administrator is created with a setup link only'); END`,
  `CREATE TRIGGER IF NOT EXISTS admin_not_by_promotion BEFORE UPDATE OF role ON users WHEN NEW.role = 'admin' AND OLD.role <> 'admin'
    BEGIN SELECT RAISE(ABORT, 'An administrator is created with a setup link only'); END`,
];

const digest = (token: string) => createHash("sha256").update(token).digest("hex");
export const accountEmail = (value: unknown) => typeof value === "string" ? value.trim().toLowerCase() : "";

/** A link that works once and for one day. Only its fingerprint is kept, so the database cannot give it away. Only the newest link of a role works. */
export function createAccountLink(db: Database.Database, role: AccountRole): string {
  const token = randomBytes(32).toString("base64url");
  db.prepare("UPDATE account_links SET expires_at = datetime('now') WHERE role = ? AND used_at IS NULL AND expires_at > datetime('now')").run(role);
  db.prepare("INSERT INTO account_links (id, role, token_hash, expires_at) VALUES (?, ?, ?, datetime('now', '+1 day'))").run(randomUUID(), role, digest(token));
  return token;
}
const openLink = (db: Database.Database, token: string) => db.prepare(
  "SELECT id, role FROM account_links WHERE token_hash = ? AND used_at IS NULL AND expires_at > datetime('now')").get(digest(token)) as { id: string; role: AccountRole } | undefined;
export const isAccountLink = (db: Database.Database, token: string) => openLink(db, token) !== undefined;

/** Replaces a password. Everybody who was signed in with the old one is signed out. */
export function setPassword(db: Database.Database, id: string, passwordHash: string): void {
  db.prepare("UPDATE users SET password_hash = ?, session_version = session_version + 1 WHERE id = ?").run(passwordHash, id);
}

export type LinkResult = "created" | "password_changed" | "expired" | "taken";
/** Uses the link up. An address that already has this role gets the new password, which is how a forgotten one is replaced. */
export function redeemAccountLink(db: Database.Database, token: string, email: string, passwordHash: string): LinkResult {
  return db.transaction((): LinkResult => {
    const link = openLink(db, token);
    if (!link) return "expired";
    const known = db.prepare("SELECT id, role FROM users WHERE lower(email) = ?").get(email) as { id: string; role: AccountRole } | undefined;
    if (known && known.role !== link.role) return "taken";
    const id = known?.id ?? randomUUID();
    db.prepare("UPDATE account_links SET used_at = datetime('now'), user_id = ? WHERE id = ?").run(id, link.id);
    if (known) setPassword(db, id, passwordHash);
    else db.prepare("INSERT INTO users (id, email, password_hash, role) VALUES (?, ?, ?, ?)").run(id, email, passwordHash, link.role);
    return known ? "password_changed" : "created";
  }).immediate();
}
