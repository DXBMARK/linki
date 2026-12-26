// Lists read in the operator's browser: pages are staged, applied after the account check, resumable and never counted twice.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { leadListUrl, readBrowserBatch } from "../lib/linkedin/browser-leads.ts";
import { confirmJob, JobRefused, jobReport, latestJob, openJob, pauseJob, stageBatch } from "../lib/linkedin/browser-jobs.ts";

const LIST = "https://www.linkedin.com/sales/lists/people/7000000000000000001";
const schema = [...readFileSync(new URL("../lib/db.ts", import.meta.url), "utf8").matchAll(/`(CREATE TABLE IF NOT EXISTS (?:browser_job|account_relationships)[^`]+)`/g)].map(m => m[1]);
assert.equal(schema.length, 4);
function open() {
  const db = new DatabaseSync(":memory:");
  let depth = 0;
  db.transaction = work => (...args) => {
    const at = `s${depth++}`;
    db.exec(`SAVEPOINT ${at}`);
    try { const r = work(...args); db.exec(`RELEASE ${at}`); return r; } catch (e) { db.exec(`ROLLBACK TO ${at}; RELEASE ${at}`); throw e; } finally { depth--; }
  };
  const cols = "first_name,last_name,full_name,title,company,location,degree,object_urn,summary,open_link,company_industry,company_location,tenure_months,spotlight_badges,connection_requested_at,connected_at";
  db.exec(`CREATE TABLE lists (id TEXT PRIMARY KEY, sales_nav_url TEXT, account_id TEXT);
    CREATE TABLE accounts (id TEXT PRIMARY KEY, li_profile TEXT);
    CREATE TABLE companies (id TEXT PRIMARY KEY, name TEXT, domain TEXT, website TEXT); CREATE TABLE targets (id TEXT PRIMARY KEY, company_id TEXT, linkedin_url TEXT UNIQUE, sales_nav_url TEXT, ${cols});
    CREATE TABLE list_targets (list_id TEXT, target_id TEXT, PRIMARY KEY (list_id, target_id));
    CREATE TABLE list_imports (id TEXT, list_id TEXT, status TEXT, source TEXT);
    ${schema.join(";")};
    CREATE INDEX idx_targets_lead_key ON targets(substr(sales_nav_url, 1, instr(sales_nav_url, ',')));
    INSERT INTO lists (id) VALUES ('l'),('m'); INSERT INTO accounts VALUES ('a','owner-a'),('b','owner-b'),('new',NULL);`);
  return db;
}
const lead = (n, change = {}) => ({ url: `https://www.linkedin.com/sales/lead/ACw${n},NAME_SEARCH,t`, name: `Lead ${n}`, title: "Owner", company: null, location: null, degree: 2, ...change });
const leads = (from, to, change) => Array.from({ length: Math.max(0, to - from + 1) }, (_, i) => lead(from + i, change));
const stage = (db, id, page, total, rows) => stageBatch(db, id, "u", readBrowserBatch({ page, total, leads: rows }));
const start = (db, kind = "import", listId = "l", accountId = "a") => openJob(db, { kind, listId, accountId, userId: "u", url: LIST }).job;
const members = (db, list = "l") => db.prepare("SELECT count(*) n FROM list_targets WHERE list_id = ?").get(list).n;
const refused = (work, status) => assert.throws(work, error => error instanceof JobRefused && error.status === status);
/** Reads a whole list of `size` leads the way the extension does. */
function readAll(db, job, size, { from = job.next_page, checkEvery = 10, until = Infinity } = {}) {
  const pages = Math.ceil(size / 25);
  for (let page = from; page <= Math.min(pages, until); page++) {
    stage(db, job.id, page, size, leads((page - 1) * 25 + 1, Math.min(size, page * 25)));
    if (page % checkEvery === 0 || page === pages) confirmJob(db, job.id, "u", "owner-a", page === pages);
  }
  return jobReport(db, job.id);
}

for (const size of [1, 25, 26, 999, 1000, 1001, 2000]) {
  test(`a list of ${size} leads is imported once and replays change nothing`, t => {
    const db = open(), began = performance.now();
    const report = readAll(db, start(db), size);
    assert.equal(report.status, "done"); assert.equal(report.read, size); assert.equal(report.added, size); assert.equal(members(db), size);
    const again = readAll(db, start(db), size);
    assert.equal(again.status, "done"); assert.equal(again.added, 0); assert.equal(again.matched, size); assert.equal(again.unchanged, size);
    assert.equal(members(db), size); assert.equal(db.prepare("SELECT count(*) n FROM targets").get().n, size);
    t.diagnostic(`${size} leads imported twice in ${Math.round(performance.now() - began)} ms, ${Math.round(process.memoryUsage().rss / 1e6)} MB resident`);
  });
}
test("a list in which no page could be read leaves the saved link and leads alone", () => {
  const db = open();
  readAll(db, start(db), 3);
  const other = openJob(db, { kind: "import", listId: "l", accountId: "a", userId: "u", url: LIST.slice(0, -1) + "2" }).job;
  refused(() => confirmJob(db, other.id, "u", "owner-a", true), 409);
  pauseJob(db, other.id, "u", "LinkedIn showed no leads on page 1.");
  assert.equal(db.prepare("SELECT sales_nav_url u FROM lists WHERE id = 'l'").get().u, LIST); assert.equal(members(db), 3);
});
test("overlapping, reordered and duplicate rows count once; a short read is not called complete", () => {
  const db = open(), job = start(db);
  stage(db, job.id, 1, 60, leads(1, 25).reverse());
  stage(db, job.id, 2, 60, leads(16, 40)); // the list moved while it was read
  stage(db, job.id, 3, 60, [...leads(41, 44), lead(44)]);
  const report = confirmJob(db, job.id, "u", "owner-a", true);
  assert.equal(report.status, "incomplete"); assert.equal(report.read, 44); assert.equal(members(db), 44); assert.match(report.error, /60 leads and 44/);
});
test("a list that ends before LinkedIn's own total is never called complete", () => {
  const db = open(), job = start(db);
  stage(db, job.id, 1, 26, leads(1, 25));
  assert.equal(confirmJob(db, job.id, "u", "owner-a", true).status, "incomplete");
});
test("switching from account A to B in the middle writes nothing of the unchecked pages", () => {
  const db = open(), first = start(db);
  stage(db, first.id, 1, 50, leads(1, 25));
  refused(() => confirmJob(db, first.id, "u", "owner-b", false), 409);
  assert.equal(members(db), 0); assert.equal(db.prepare("SELECT count(*) n FROM targets").get().n, 0);
  assert.equal(jobReport(db, first.id).status, "error"); assert.equal(db.prepare("SELECT sales_nav_url u FROM lists WHERE id = 'l'").get().u, null);
  const second = start(db);
  stage(db, second.id, 1, 50, leads(1, 25)); confirmJob(db, second.id, "u", "owner-a", false);
  stage(db, second.id, 2, 50, leads(26, 50));
  refused(() => confirmJob(db, second.id, "u", "owner-b", true), 409);
  assert.equal(members(db), 25, "pages confirmed before the switch stay");
});
test("an interrupted read continues after its last confirmed page", () => {
  const db = open(), job = start(db);
  readAll(db, job, 1000, { until: 17 });
  assert.equal(members(db), 250);
  assert.equal(pauseJob(db, job.id, "u", "The LinkedIn tab was closed.").status, "paused");
  refused(() => stage(db, job.id, 18, 1000, leads(426, 450)), 409);
  const resumed = start(db);
  assert.equal(resumed.id, job.id); assert.equal(resumed.next_page, 11);
  const report = readAll(db, resumed, 1000);
  assert.equal(report.status, "done"); assert.equal(report.added, 1000); assert.equal(members(db), 1000);
});
test("each step can be sent again without effect, and pages cannot be skipped or altered", () => {
  const db = open(), job = start(db);
  stage(db, job.id, 1, 26, leads(1, 25)); stage(db, job.id, 1, 26, leads(1, 25));
  refused(() => stage(db, job.id, 1, 26, leads(2, 26)), 409);
  refused(() => stage(db, job.id, 3, 26, leads(26, 26)), 409);
  stage(db, job.id, 2, 26, leads(26, 26));
  const done = confirmJob(db, job.id, "u", "owner-a", true);
  assert.deepEqual(confirmJob(db, job.id, "u", "owner-a", true), done);
  refused(() => stage(db, job.id, 3, 26, leads(27, 27)), 409);
  assert.equal(db.prepare("SELECT count(*) n FROM browser_job_batches WHERE leads IS NOT NULL").get().n, 0, "applied pages keep no lead data");
});
test("a job belongs to its operator, account, list and link", () => {
  const db = open(), job = start(db);
  refused(() => stageBatch(db, job.id, "someone", readBrowserBatch({ page: 1, total: 1, leads: [lead(1)] })), 404);
  refused(() => confirmJob(db, job.id, "someone", "owner-a", true), 404);
  refused(() => pauseJob(db, job.id, "someone", "x"), 404);
  refused(() => start(db, "import", "l", "new"), 409);
  refused(() => start(db, "import", "none"), 404);
  refused(() => start(db, "sync"), 409);
  readAll(db, job, 2);
  refused(() => start(db, "import", "l", "b"), 409);
  refused(() => openJob(db, { kind: "sync", listId: "l", accountId: "a", userId: "u", url: LIST.slice(0, -1) + "2" }), 409);
  assert.equal(start(db, "sync").status, "running", "the first import is enough to sync");
});
test("a sync updates members only and reports every lead it read", () => {
  const db = open();
  readAll(db, start(db), 4);
  db.prepare("DELETE FROM list_targets WHERE target_id = (SELECT id FROM targets WHERE full_name = 'Lead 4')").run();
  db.prepare("UPDATE targets SET connection_requested_at = '2026-01-01' WHERE full_name IN ('Lead 1','Lead 3')").run();
  const job = start(db, "sync");
  stage(db, job.id, 1, 4, [lead(1, { degree: 1 }), lead(2, { degree: 1 }), lead(4, { degree: 1 }), lead(5, { degree: null })]);
  const { read, matched, changed, unchanged, unknown, skipped, accepted, missing } = confirmJob(db, job.id, "u", "owner-a", true);
  assert.deepEqual({ read, matched, changed, unchanged, unknown, skipped, accepted, missing }, { read: 4, matched: 2, changed: 2, unchanged: 0, unknown: 0, skipped: 2, accepted: 1, missing: 1 });
  assert.deepEqual(db.prepare("SELECT degree d, connected_at IS NOT NULL c FROM targets ORDER BY full_name").all().map(r => [r.d, r.c]), [[1, 1], [1, 0], [2, 0], [2, 0]]);
  assert.equal(members(db), 3);
});
test("two accounts keep their own connection to a lead they share", () => {
  const db = open();
  readAll(db, start(db), 1);
  db.prepare("UPDATE targets SET connection_requested_at = '2026-01-01'").run();
  const other = start(db, "import", "m", "b");
  stage(db, other.id, 1, 1, [lead(1, { degree: 1 })]);
  assert.equal(confirmJob(db, other.id, "u", "owner-b", true).accepted, 0, "seen as 1st for the first time is not an acceptance");
  assert.deepEqual(db.prepare("SELECT account_id a, degree d FROM account_relationships ORDER BY a").all().map(r => ({ ...r })), [{ a: "a", d: 2 }, { a: "b", d: 1 }]);
  assert.deepEqual({ ...db.prepare("SELECT degree d, connected_at c FROM targets").get() }, { d: 2, c: null }, "the lead keeps the first account's view");
});
test("a job that went silent is reported as paused, not running", () => {
  const db = open(), job = start(db);
  assert.equal(latestJob(db, "l").status, "running");
  db.prepare("UPDATE browser_jobs SET updated_at = datetime('now', '-3 minutes') WHERE id = ?").run(job.id);
  assert.equal(latestJob(db, "l", "import").status, "paused"); assert.equal(latestJob(db, "l", "sync"), null);
});
test("only plain lead rows of one page are accepted", () => {
  const body = { page: 1, total: 1, leads: [lead(1)] };
  assert.equal(readBrowserBatch(body).profiles.length, 1);
  assert.equal(readBrowserBatch({ ...body, leads: [lead(1, { name: "ليلى الاختبار 測試 🏠".padEnd(400, "é") })] }).profiles.length, 1);
  assert.equal(readBrowserBatch({ page: 1, total: 0, leads: [] }).profiles.length, 0);
  for (const change of [{ page: 0 }, { page: 1.5 }, { total: "1" }, { total: 1.2 }, { total: -1 }, { leads: "x" }, { leads: leads(1, 26) }, { leads: [null] },
    ...[{ url: "javascript:alert(1)" }, { url: "https://evil.example/sales/lead/ACw1,NAME_SEARCH,x" }, { url: lead(1).url + "?a=1" }, { name: " " }, { name: 1 }, { title: "x".repeat(501) }, { company: {} }, { degree: 4 }, { degree: undefined }].map(bad => ({ leads: [lead(1, bad)] }))])
    assert.equal(readBrowserBatch({ ...body, ...change }), null, JSON.stringify(change).slice(0, 80));
  assert.equal(readBrowserBatch(null), null);
});
test("a list link is reduced to the list itself", () => {
  assert.equal(leadListUrl(` ${LIST}?page=3&sortCriteria=X#y `), LIST);
  for (const bad of ["https://www.linkedin.com/in/a", LIST + " x", LIST.replace("linkedin.com", "linkedin.com.example"), "javascript:alert(1)", null, 5]) assert.equal(leadListUrl(bad), null);
});
