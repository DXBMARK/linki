#!/usr/bin/env node
// Gives the records of one account to another, for example when somebody leaves, or when a first shared account gives way to
// accounts of their own. Run it on the server, in the Linki container:
//
//   node scripts/move-records.mjs plan <from address> <to address>                    what would move. Changes nothing
//   node scripts/move-records.mjs move <from address> <to address> --owner-agreed     moves it, and prints the number of the move
//   node scripts/move-records.mjs undo <number of the move>                           puts everything back
//   node scripts/move-records.mjs moves                                               every move so far
//
// Only the name on a record changes. Its times and contents stay, and record_moves keeps whose it was, for good. No account is
// created, changed, signed out or deleted. Make a backup first.
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";

/** Records that name the account which did the work: table, the column with the account, the column that tells the rows apart. */
const RECORDS = [["browser_jobs", "user_id", "id"], ["account_reads", "user_id", "id"], ["csv_imports", "user_id", "id"], ["enrichment_jobs", "user_id", "id"], ["company_link_batches", "user_id", "id"], ["data_exports", "user_id", "id"], ["linkedin_oidc_receipts", "operator_id", "account_id"]];
/** These belong to the sign-in itself, so they stay: open sign-ins and one-time links are not work that somebody did. */
const STAY = ["account_links", "linkedin_oidc_attempts", "oauth_auth_codes", "oauth_tokens"];

const [command, one, two, agreed] = process.argv.slice(2), stop = message => { console.error(message); process.exit(1); };
if (!["plan", "move", "undo", "moves"].includes(command)) stop("Say what to do: plan, move, undo or moves");
const file = process.env.LINKI_DB_PATH || path.join(process.cwd(), "linki.db");
if (!existsSync(file)) stop(`No Linki database at ${file}`);
const db = new Database(file, { fileMustExist: true, readonly: command === "plan" || command === "moves" });
db.pragma("busy_timeout = 5000");
const tables = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map(t => t.name));
const account = address => db.prepare("SELECT id, email FROM users WHERE lower(email) = ?").get((address ?? "").trim().toLowerCase()) ?? stop(`There is no account with the address ${address ?? "(none given)"}`);
const counts = id => RECORDS.filter(([table]) => tables.has(table)).map(([table, column]) => [table, db.prepare(`SELECT count(*) n FROM ${table} WHERE ${column} = ?`).get(id).n]).filter(([, n]) => n);
const show = rows => { for (const [table, n] of rows) console.log(`${String(n).padStart(6)}  ${table}`); console.log(`${String(rows.reduce((sum, [, n]) => sum + n, 0)).padStart(6)}  in all`); };
// A table that names an account and is not listed above would be left behind without a word.
const unknown = [...tables].filter(t => ![...RECORDS.map(r => r[0]), ...STAY, "record_moves"].includes(t) && db.prepare("SELECT 1 FROM pragma_table_info(?) WHERE name IN ('user_id', 'operator_id', 'owner_id')").get(t));

if (command === "moves") {
  const rows = tables.has("record_moves") ? db.prepare("SELECT move_id, from_email, to_email, count(*) n, min(moved_at) moved_at, max(undone_at) undone_at FROM record_moves GROUP BY move_id ORDER BY moved_at").all() : [];
  for (const r of rows) console.log(`${r.move_id}\t${r.from_email} to ${r.to_email}\t${r.n} records\t${r.moved_at}${r.undone_at ? `\tput back ${r.undone_at}` : ""}`);
  if (!rows.length) console.log("Nothing was moved yet");
} else if (command === "undo") {
  if (!tables.has("record_moves")) stop("Nothing was moved yet");
  const back = db.transaction(() => {
    const rows = db.prepare("SELECT * FROM record_moves WHERE move_id = ? AND undone_at IS NULL").all(one ?? "");
    if (!rows.length) stop("There is no open move with this number");
    if (!db.prepare("SELECT 1 FROM users WHERE id = ?").get(rows[0].from_id)) stop(`The account ${rows[0].from_email} is no longer here, so nothing was put back`);
    // Records that moved on since then are with somebody else. Going back is only possible in order, the last move first.
    const later = db.prepare("SELECT l.move_id FROM record_moves l JOIN record_moves r ON r.record_table = l.record_table AND r.record_id = l.record_id WHERE r.move_id = ? AND l.move_id <> r.move_id AND l.rowid > r.rowid AND l.undone_at IS NULL LIMIT 1").get(one);
    if (later) stop(`These records were moved again. Put back ${later.move_id} first. Nothing was changed`);
    let n = 0;
    for (const r of rows) {
      const [table, column, key] = RECORDS.find(([name]) => name === r.record_table);
      n += db.prepare(`UPDATE ${table} SET ${column} = ? WHERE ${key} = ? AND ${column} = ?`).run(r.from_id, r.record_id, r.to_id).changes;
    }
    db.prepare("UPDATE record_moves SET undone_at = datetime('now') WHERE move_id = ?").run(one);
    return [n, rows.length];
  }).immediate();
  console.log(`Put back: ${back[0]} of ${back[1]} records`);
  if (back[0] !== back[1]) console.log("The others were deleted in Linki since then");
} else {
  const from = account(one), to = account(two);
  if (from.id === to.id) stop("Both addresses are the same account");
  if (unknown.length) stop(`This version of Linki has records this script does not know: ${unknown.join(", ")}. Nothing was changed`);
  if (command === "plan") { console.log(`From ${from.email} to ${to.email}:`); show(counts(from.id)); process.exit(0); }
  if (agreed !== "--owner-agreed") stop("This changes whose name is on the records. If the owner of this Linki has agreed to it, add --owner-agreed");
  const id = randomUUID(), rows = db.transaction(() => {
    db.exec("CREATE TABLE IF NOT EXISTS record_moves (move_id TEXT NOT NULL, record_table TEXT NOT NULL, record_id TEXT NOT NULL, from_id TEXT NOT NULL, from_email TEXT NOT NULL, to_id TEXT NOT NULL, to_email TEXT NOT NULL, moved_at TEXT NOT NULL DEFAULT (datetime('now')), undone_at TEXT, PRIMARY KEY (move_id, record_table, record_id))");
    const before = counts(from.id);
    if (!before.length) stop("This account has no records to move");
    for (const [table, column, key] of RECORDS.filter(([name]) => tables.has(name))) {
      db.prepare(`INSERT INTO record_moves (move_id, record_table, record_id, from_id, from_email, to_id, to_email) SELECT ?, ?, ${key}, ?, ?, ?, ? FROM ${table} WHERE ${column} = ?`).run(id, table, from.id, from.email, to.id, to.email, from.id);
      db.prepare(`UPDATE ${table} SET ${column} = ? WHERE ${column} = ?`).run(to.id, from.id);
    }
    if (counts(from.id).length) throw new Error("records were left behind");
    return before;
  }).immediate();
  console.log(`Moved from ${from.email} to ${to.email}:`); show(rows);
  console.log(`To put everything back: node scripts/move-records.mjs undo ${id}`);
}
