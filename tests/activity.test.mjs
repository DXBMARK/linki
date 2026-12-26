// The record of what Linki did: complete for new jobs, honest about what older ones did not store, and without names when downloaded.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import Database from "better-sqlite3";
import { importCsv, recordCsvImport } from "../lib/csv-import.ts";
import { listActivity, redacted } from "../lib/activity.ts";
import { confirmJob, jobReport, openJob, pauseJob, stageBatch } from "../lib/linkedin/browser-jobs.ts";
import { extensionVersion, readBrowserBatch } from "../lib/linkedin/browser-leads.ts";
import { saveBrowserStats } from "../lib/linkedin/browser-stats.ts";
import { ENRICHMENT_TABLES } from "../lib/openenrich/jobs.ts";

const LIST = "https://www.linkedin.com/sales/lists/people/7000000000000000001", SHA = "a".repeat(40);
const source = readFileSync(new URL("../lib/db.ts", import.meta.url), "utf8");
const tables = [...source.matchAll(/`(CREATE TABLE IF NOT EXISTS (?:browser_job|account_re|csv_imports|data_exports)[^`]+)`/g)].map(m => m[1]);
function open() {
  const db = new Database(":memory:");
  db.exec(`CREATE TABLE lists (id TEXT PRIMARY KEY, name TEXT, sales_nav_url TEXT, account_id TEXT);
    CREATE TABLE accounts (id TEXT PRIMARY KEY, name TEXT, li_profile TEXT, li_connections INT, li_pending INT, li_profile_views INT, li_views_period TEXT, li_stats_source TEXT, li_stats_synced_at TEXT);
    CREATE TABLE companies (id TEXT PRIMARY KEY, name TEXT, domain TEXT, website TEXT); CREATE TABLE targets (id TEXT PRIMARY KEY, company_id TEXT, linkedin_url TEXT UNIQUE, sales_nav_url TEXT, first_name, last_name, full_name, title, company, location, degree, object_urn, summary, open_link, company_industry, company_location, tenure_months, spotlight_badges, connection_requested_at, connected_at);
    CREATE TABLE list_targets (list_id TEXT, target_id TEXT, PRIMARY KEY (list_id, target_id));
    CREATE TABLE list_imports (id TEXT, list_id TEXT, status TEXT, total INT, count INT, imported INT, skipped INT, error TEXT, started_at TEXT, finished_at TEXT, account_id TEXT, sales_nav_url TEXT, source TEXT);
    ${tables.join(";")}; ${ENRICHMENT_TABLES.join(";")};
    INSERT INTO lists (id, name) VALUES ('l', 'Demo list'); INSERT INTO accounts (id, name, li_profile) VALUES ('a', 'Demo owner', 'demo-owner');`);
  return db;
}
const lead = (n, degree = 2) => ({ url: `https://www.linkedin.com/sales/lead/ACw${n},NAME_SEARCH,t`, name: `Lead ${n}`, title: null, company: null, location: null, degree });
function read(db, kind, rows, extension = "1.4.0") {
  const { job } = openJob(db, { kind, listId: "l", accountId: "a", userId: "u", url: LIST, extension });
  stageBatch(db, job.id, "u", readBrowserBatch({ page: 1, total: rows.length, leads: rows }));
  return confirmJob(db, job.id, "u", "demo-owner", true);
}

test("a first status is recorded, a different one is a change, the same one is neither", t => {
  process.env.APP_REVISION = SHA; t.after(() => { delete process.env.APP_REVISION; });
  const db = open(), counts = r => [r.first_seen, r.changed, r.unchanged];
  assert.deepEqual(counts(read(db, "import", [lead(1), lead(2)])), [2, 0, 0]);
  assert.deepEqual(counts(read(db, "sync", [lead(1, 1), lead(2)])), [0, 1, 1]);
  const [sync, first] = listActivity(db, "u").sort((a, b) => b.kind.localeCompare(a.kind));
  assert.deepEqual([sync.kind, sync.counts.changed, sync.extension_version, sync.app_revision, sync.gaps], ["list_sync", 1, "1.4.0", SHA, []]);
  assert.deepEqual([first.counts.added, first.now, first.list_key === sync.list_key], [2, { members: 2, duplicates: 0 }, true]);
  assert.deepEqual(listActivity(db, "someone else"), [], "another operator's reads are not shown");
});
test("a read continued with another version keeps both", () => {
  const db = open(), start = extension => openJob(db, { kind: "import", listId: "l", accountId: "a", userId: "u", url: LIST, extension }).job;
  const { id } = start("1.3.0"); pauseJob(db, id, "u", "The browser is signed in as linkedin.com/in/someone-else, not this account.");
  assert.equal(start("1.4.0").extension_version, "1.3.0, 1.4.0"); assert.equal(start("1.4.0").extension_version, "1.3.0, 1.4.0"); assert.equal(jobReport(db, id).status, "running");
  for (const [said, kept] of [["1.4.0", "1.4.0"], ["1.4", "1.4"], ["<b>", null], ["1.4.0; x", null], [4, null], [undefined, null]]) assert.equal(extensionVersion(said), kept);
});
test("older records say what they do not know", () => {
  const db = open();
  db.exec(`INSERT INTO list_imports VALUES ('old', 'l', 'done', 25, 25, 0, 25, NULL, '2026-01-02 10:00:00', '2026-01-02 10:00:00', NULL, '${LIST}', 'browser'),
    ('server', 'l', 'error', 0, 0, 0, 0, 'LinkedIn session has ended', '2026-01-01 10:00:00', '2026-01-01 10:00:19', 'a', '${LIST}', 'linkedin')`);
  db.exec("UPDATE accounts SET li_connections = 10, li_pending = 0, li_profile_views = 0, li_stats_synced_at = '2026-01-01 09:00:00'");
  const [old, server, numbers] = listActivity(db, "u");
  assert.deepEqual([old.counts.changed, old.account, old.extension_version], [null, null, null]);
  assert.deepEqual(old.gaps, ["LinkedIn account", "extension version", "Linki version", "which details of known people changed"]);
  assert.deepEqual([server.source, server.gaps], ["server_session", ["Linki version"]]);
  assert.equal(numbers.source, "unknown"); assert.ok(numbers.gaps.includes("how the numbers were read"));
  // A job from before versions were kept counted first observations as changes.
  read(db, "import", [lead(1)], null); db.exec("UPDATE browser_job_batches SET changed = 1, first_seen = 0");
  const job = listActivity(db, "u").find(a => a.id !== "old" && a.kind === "import" && a.source === "browser_extension");
  assert.deepEqual([job.counts.changed, job.counts.first_seen], [null, null]);
});
test("each read of the account numbers is kept, and the latest one is not listed twice", () => {
  const db = open(), numbers = connections => ({ profile: "demo-owner", connections, pending: 1, profile_views: 2, period: "Past 90 days" });
  for (const n of [10, 12]) assert.equal(saveBrowserStats(db, "a", numbers(n), { userId: "u", extension: "1.4.0" }), "saved");
  assert.equal(saveBrowserStats(db, "a", { ...numbers(99), profile: "other" }, { userId: "u", extension: null }), "other");
  assert.deepEqual(listActivity(db, "u").map(a => [a.kind, a.counts.connections]).sort(), [["account_sync", 10], ["account_sync", 12]]);
});
test("the download carries no names", () => {
  const db = open(); read(db, "import", [lead(1)]);
  const { job } = openJob(db, { kind: "sync", listId: "l", accountId: "a", userId: "u", url: LIST }); pauseJob(db, job.id, "u", "Signed in as linkedin.com/in/someone-else, which is not this account.");
  assert.doesNotMatch(JSON.stringify(listActivity(db, "u").map(redacted)), /Demo|demo-owner|someone-else|7000000000000000001|Lead 1/);
});
test("a file import leaves a receipt, and a repeat of the same file adds nobody", () => {
  const db = open();
  db.exec("ALTER TABLE targets ADD COLUMN email TEXT; " + ["city", "country", "phone", "headline", "notes"].map(c => `ALTER TABLE targets ADD COLUMN ${c} TEXT;`).join(""));
  const file = "linkedin_url,first_name,last_name\nhttps://www.linkedin.com/in/demo-one,Demo,One\nhttps://www.linkedin.com/in/demo-two,Demo,Two\n";
  const load = csv => { recordCsvImport(db, "l", "u", importCsv(db, "l", csv), SHA); db.exec("UPDATE csv_imports SET imported_at = datetime(imported_at, '-1 minute')"); return listActivity(db, "u")[0]; };
  const first = load(file);
  assert.deepEqual([first.kind, first.source, first.status, first.error, first.counts], ["import", "csv_file", "done", null, { read: 2, added: 2, known_added: 0, already: 0, rejected: 0 }]);
  assert.deepEqual(load(file).counts, { read: 2, added: 0, known_added: 0, already: 2, rejected: 0 });
  const partly = load(file + ",No,Address\n");
  assert.deepEqual([partly.status, partly.counts.rejected, partly.now], ["incomplete", 1, { members: 2, duplicates: 0 }]);
  assert.match(partly.error, /^Row 4: needs at least a linkedin_url or an email/);
  assert.deepEqual(listActivity(db, "someone else"), []);
});
