import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";

const script = fileURLToPath(new URL("../scripts/move-records.mjs", import.meta.url)), OLD = "first@example.invalid", NEW = "person@example.invalid";
test("records move to another account with their times and their history, and come back", t => {
  const tmp = mkdtempSync(join(tmpdir(), "linki-move-")), file = join(tmp, "app.db"); t.after(() => rmSync(tmp, { recursive: true, force: true }));
  const db = new Database(file); t.after(() => db.close());
  db.exec(`CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT, role TEXT, session_version INTEGER DEFAULT 1); INSERT INTO users (id, email, role) VALUES ('o', 'First@example.invalid', 'owner'), ('n', '${NEW}', 'admin'), ('x', 'other@example.invalid', 'owner');
    CREATE TABLE browser_jobs (id TEXT PRIMARY KEY, user_id TEXT, started_at TEXT); INSERT INTO browser_jobs VALUES ('j1', 'o', '2026-12-24 10:00:00'), ('j2', 'o', '2026-12-25 10:00:00'), ('j3', 'x', '2026-12-25 11:00:00');
    CREATE TABLE enrichment_jobs (id TEXT PRIMARY KEY, user_id TEXT, request_key TEXT, started_at TEXT, UNIQUE (user_id, request_key)); INSERT INTO enrichment_jobs VALUES ('e1', 'o', 'k', '2026-12-23 07:27:30');
    CREATE TABLE linkedin_oidc_receipts (account_id TEXT PRIMARY KEY, operator_id TEXT, verified_at INTEGER); INSERT INTO linkedin_oidc_receipts VALUES ('acc', 'o', 1766500000);
    CREATE TABLE account_links (id TEXT, user_id TEXT); INSERT INTO account_links VALUES ('l', 'n');`);
  const all = () => JSON.stringify(["users", "browser_jobs", "enrichment_jobs", "linkedin_oidc_receipts", "account_links"].map(table => db.prepare(`SELECT * FROM ${table} ORDER BY 1`).all())), before = all();
  const run = (...args) => { const r = spawnSync(process.execPath, [script, ...args], { env: { ...process.env, LINKI_DB_PATH: file }, encoding: "utf8" }); return { ok: r.status === 0, text: r.stdout + r.stderr }; };
  const plan = run("plan", OLD, NEW); assert.ok(plan.ok, plan.text); assert.match(plan.text, /2 {2}browser_jobs\n +1 {2}enrichment_jobs\n +1 {2}linkedin_oidc_receipts\n +4 {2}in all/); assert.equal(all(), before, "a plan changes nothing");
  assert.match(run("moves").text, /Nothing was moved yet/);
  for (const [args, why] of [[["move", OLD, NEW], /--owner-agreed/], [["move", OLD, OLD, "--owner-agreed"], /same account/], [["move", "nobody@example.invalid", NEW, "--owner-agreed"], /no account/], [["undo", "x"], /Nothing was moved/], [[], /Say what to do/]]) { const r = run(...args); assert.equal(r.ok, false); assert.match(r.text, why); }
  assert.equal(all(), before, "a refusal changes nothing");

  const moved = run("move", OLD, NEW, "--owner-agreed"); assert.ok(moved.ok, moved.text); const id = /undo ([0-9a-f-]{36})/.exec(moved.text)[1];
  assert.deepEqual(db.prepare("SELECT id, user_id, started_at FROM browser_jobs ORDER BY id").all().map(r => Object.values(r)), [["j1", "n", "2026-12-24 10:00:00"], ["j2", "n", "2026-12-25 10:00:00"], ["j3", "x", "2026-12-25 11:00:00"]], "only the name changes, and only on the records of that account");
  assert.deepEqual(db.prepare("SELECT record_table, record_id, from_email FROM record_moves ORDER BY 1, 2").all().map(r => Object.values(r)), [["browser_jobs", "j1", "First@example.invalid"], ["browser_jobs", "j2", "First@example.invalid"], ["enrichment_jobs", "e1", "First@example.invalid"], ["linkedin_oidc_receipts", "acc", "First@example.invalid"]]);
  assert.deepEqual(db.prepare("SELECT * FROM users ORDER BY id").all(), JSON.parse(before)[0].sort((a, b) => a.id.localeCompare(b.id)), "no account changes");
  assert.equal(run("move", OLD, NEW, "--owner-agreed").ok, false, "there is nothing left to move");
  db.prepare("INSERT INTO browser_jobs VALUES ('j4', 'n', 'later')").run(); assert.match(run("undo", id).text, /Put back: 4 of 4/); db.prepare("DELETE FROM browser_jobs WHERE id = 'j4'").run();
  assert.equal(all(), before, "everything is as it was, and later work stays with who did it"); assert.equal(run("undo", id).ok, false, "once"); assert.match(run("moves").text, /4 records.*put back/);

  const first = /undo (\S+)/.exec(run("move", OLD, NEW, "--owner-agreed").text)[1], second = /undo (\S+)/.exec(run("move", NEW, "other@example.invalid", "--owner-agreed").text)[1];
  const early = run("undo", first); assert.equal(early.ok, false); assert.ok(early.text.includes(second), "it says what has to go back first"); assert.match(run("undo", second).text, /4 of 4/); assert.match(run("undo", first).text, /4 of 4/); assert.equal(all(), before);
  db.exec("CREATE TABLE later_feature (id TEXT, user_id TEXT)"); const unsure = run("move", OLD, NEW, "--owner-agreed"); assert.equal(unsure.ok, false); assert.match(unsure.text, /later_feature/); assert.equal(all(), before);
});
test("the script knows every table of this Linki that names an account", async () => {
  const { readFileSync } = await import("node:fs"), text = readFileSync(script, "utf8"), sources = ["lib/db.ts", "lib/accounts.ts", "lib/openenrich/jobs.ts", "lib/linkedin/oidc.ts"].map(f => readFileSync(new URL(`../${f}`, import.meta.url), "utf8")).join("\n");
  const naming = sources.split("CREATE TABLE IF NOT EXISTS ").slice(1).map(part => part.split(/[`"]|\);/)[0]).filter(body => /\b(user_id|operator_id|owner_id)\b/.test(body)).map(body => /^\w+/.exec(body)[0]);
  assert.ok(naming.length >= 6, naming.join()); for (const table of naming) assert.ok(text.includes(`"${table}"`), table);
});
