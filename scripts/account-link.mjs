#!/usr/bin/env node
// Prints a one-time link with which a person creates their own Linki account, or replaces a forgotten password.
// Nobody else sees or sets that password. Run it on the server, in the Linki container:
//
//   node scripts/account-link.mjs admin     full access, protected in the database (development and maintenance)
//   node scripts/account-link.mjs owner     full access, for the customer
//
// The link works once and for 24 hours. Send it to that person only.
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";

const role = process.argv[2];
if (role !== "admin" && role !== "owner") { console.error("Say who the link is for: admin or owner"); process.exit(1); }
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
if (!db) { console.error(`No Linki database at ${file}. Check that Linki is running and that LINKI_DB_PATH is the path it uses, then try again.`); process.exit(1); }
const token = randomBytes(32).toString("base64url");
db.prepare("INSERT INTO account_links (id, role, token_hash, expires_at) VALUES (?, ?, ?, datetime('now', '+1 day'))").run(randomUUID(), role, createHash("sha256").update(token).digest("hex"));
db.close();
const base = (process.env.NEXTAUTH_URL || "http://localhost:3000").replace(/\/api\/auth\/?$/, "").replace(/\/$/, "");
// The code stands behind the #, so it reaches no server log.
console.log(`${base}/login#setup=${token}`);
