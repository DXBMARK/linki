#!/usr/bin/env node
// What a Linki database holds, as counts only: no names, addresses or keys.
//   node scripts/install-check.mjs           prints the counts
//   node scripts/install-check.mjs --new     fails unless this is a new, empty installation. Nothing of another server may be in it
import path from "node:path";
import Database from "better-sqlite3";

const db = new Database(process.env.LINKI_DB_PATH || path.join(process.cwd(), "linki.db"), { readonly: true, fileMustExist: true });
const count = (table, where = "") => db.prepare(`SELECT count(*) n FROM ${table} ${where}`).get().n;
const found = {
  accounts: count("users"), administrators: count("users", "WHERE role = 'admin'"), openLinks: count("account_links"),
  mailboxes: count("email_accounts"), linkedinAccounts: count("accounts"), serviceKeys: count("integrations"), connectedPrograms: count("oauth_tokens") + count("oauth_clients"),
  people: count("targets"), companies: count("companies"), lists: count("lists"), campaigns: count("workflows"), replies: count("email_replies"),
};
db.close();
console.log(JSON.stringify(found));
if (process.argv.includes("--new")) {
  const left = Object.keys(found).filter(name => found[name] > 0);
  if (left.length) { console.error(`This is not a new installation. It already holds: ${left.join(", ")}`); process.exit(1); }
}
