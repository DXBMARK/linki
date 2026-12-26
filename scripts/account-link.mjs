#!/usr/bin/env node
// Who can sign in to this Linki. Run it on the server, in the Linki container:
//
//   node scripts/account-link.mjs owner                  a one-time link for the customer: full access
//   node scripts/account-link.mjs admin --owner-agreed   the same for development and maintenance, protected in the database.
//                                                        On a customer's server only after the customer has agreed to it
//   node scripts/account-link.mjs list                   the accounts, and how many links are still open
//   node scripts/account-link.mjs cancel                 makes every open link useless
//   node scripts/account-link.mjs sign-out <address>     ends every sign-in of this account; its password stays
//
// With a link a person creates their own account, or replaces a forgotten password. Nobody else sees or sets that password.
// It works once and for 24 hours. A new link for a role makes the earlier one useless. Send it to that person only.
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";

const [command, extra] = process.argv.slice(2), stop = message => { console.error(message); process.exit(1); };
if (!["owner", "admin", "list", "cancel", "sign-out"].includes(command)) stop("Say what to do: owner, admin, list, cancel or sign-out");
if (command === "admin" && extra !== "--owner-agreed") stop("An administrator has lasting access to everything on this server. If its owner has agreed to that, add --owner-agreed");
if (command === "sign-out" && !extra) stop("Say whose sign-ins should end: sign-out <address>");
const file = process.env.LINKI_DB_PATH || path.join(process.cwd(), "linki.db");
function open() {
  if (!existsSync(file)) return null;
  const db = new Database(file, { fileMustExist: true });
  db.pragma("busy_timeout = 5000");
  if (db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'account_links'").get()) return db;
  db.close();
  return null;
}
// A new server makes its database shortly after the first start.
const until = Date.now() + Number(process.env.LINKI_WAIT_SECONDS || 90) * 1000;
let db = open();
if (!db) console.error("Waiting until Linki has made its database.");
while (!db && Date.now() < until) { await new Promise(resolve => setTimeout(resolve, 1000)); db = open(); }
if (!db) stop(`No Linki database at ${file}. Check that Linki is running and that LINKI_DB_PATH is the path it uses, then try again.`);

const OPEN = "used_at IS NULL AND expires_at > datetime('now')";
const cancel = role => db.prepare(`UPDATE account_links SET expires_at = datetime('now') WHERE ${OPEN}${role ? " AND role = ?" : ""}`).run(...(role ? [role] : [])).changes;
if (command === "list") {
  for (const u of db.prepare("SELECT email, role, created_at FROM users ORDER BY created_at, email").all()) console.log(`${u.role}\t${u.email}\tsince ${u.created_at.slice(0, 10)}`);
  console.log(`Open links: ${db.prepare(`SELECT count(*) n FROM account_links WHERE ${OPEN}`).get().n}`);
} else if (command === "cancel") {
  console.log(`Links made useless: ${cancel()}`);
} else if (command === "sign-out") {
  if (!db.prepare("UPDATE users SET session_version = session_version + 1 WHERE lower(email) = ?").run(extra.trim().toLowerCase()).changes) stop("There is no account with this address");
  console.log("Every sign-in of this account has ended");
} else {
  const token = randomBytes(32).toString("base64url");
  db.transaction(() => {
    cancel(command);
    db.prepare("INSERT INTO account_links (id, role, token_hash, expires_at) VALUES (?, ?, ?, datetime('now', '+1 day'))").run(randomUUID(), command, createHash("sha256").update(token).digest("hex"));
  }).immediate();
  const base = (process.env.NEXTAUTH_URL || "http://localhost:3000").replace(/\/api\/auth\/?$/, "").replace(/\/$/, "");
  // The code stands behind the #, so it reaches no server log.
  console.log(`${base}/login#setup=${token}`);
}
db.close();
