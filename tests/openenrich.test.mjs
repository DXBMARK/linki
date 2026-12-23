import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import http from "node:http";
import test from "node:test";
import Database from "better-sqlite3";
import Papa from "papaparse";
import { PGlite } from "@electric-sql/pglite";
import { openEnrich, privateAddress, publicWebsite, readFound } from "../lib/openenrich/client.ts";
import { attribution, companyDomain, judge, namesCompany, personName } from "../lib/openenrich/evidence.ts";
import { copyResults, ENRICHMENT_TABLES, previewEnrichment, readEnrichment, runEnrichment, startEnrichment, suggestEnrichment } from "../lib/openenrich/jobs.ts";
import { EXPORT_FIELDS, exportRows } from "../lib/openenrich/labels.ts";
import { leadStore } from "../lib/openenrich/store.ts";
import { workbook } from "../lib/xlsx.ts";

const PROJECT = "00000000-0000-4000-8000-00000000000a", TOKEN = "t".repeat(48);
const ids = [1, 2, 3, 4].map(n => `00000000-0000-4000-8000-00000000010${n}`);
const APPROVED = { approved: ids.slice(0, 3), max: 3 };
const site = (domain, extra = {}) => ({ domain, title: "Acme Estates | London", description: "", mx: ["mx.acme.co.uk"], hasWebsite: true, ...extra });
const found = (email, extra = {}) => ({ email, domain: "acme.co.uk", verified: true, source: "scrape", method: "scrape", pattern: "first.last", cost: 0, ...extra });
const ada = { first: "Ada", last: "Byrne", company: "Acme Estates Ltd", domain: "acme.co.uk" };

test("a company website is a public company domain and nothing else", () => {
  for (const [typed, domain] of [["https://www.Acme.co.uk/about?x=1", "acme.co.uk"], ["acme.co.uk.", "acme.co.uk"], ["mail.acme.com", "mail.acme.com"]]) assert.equal(companyDomain(typed), domain, typed);
  for (const typed of ["", "acme", "gmail.com", "yahoo.co.uk", "linkedin.com/company/acme", "10.0.0.1", "localhost", "db.internal", "x.invalid", "acme.co.uk:8790", "user@acme.co.uk", "[::1]", null, 5]) assert.equal(companyDomain(typed), null, String(typed));
});
test("names lose titles, letters and symbols, and need two parts", () => {
  assert.deepEqual(personName({ full_name: "Dr. Ada 🏠 Byrne (née Cole), MRICS" }), { first: "Ada", last: "Byrne" });
  assert.deepEqual(personName({ full_name: "Zoë van der Ælst" }), { first: "Zoë", last: "Ælst" });
  assert.deepEqual(personName({ full_name: "محمد السيد" }), { first: "محمد", last: "السيد" });
  assert.equal(personName({ full_name: "Ada" }), null); assert.equal(personName({ full_name: "Ada B." }), null);
});
test("the website has to name the company", () => {
  assert.equal(namesCompany("Acme Estates Ltd", site("other.com")), true);
  assert.equal(namesCompany("Acme-Estates", site("acmeestates.com", { title: "Welcome" })), true);
  assert.equal(namesCompany("Northwind Capital", site("acme.co.uk")), false);
  assert.equal(namesCompany(null, site("acme.co.uk")), false);
});
test("only the person's full name in the address points to the person", () => {
  const zoe = { first: "Zoë", last: "Byrne" };
  for (const local of ["zoe.byrne", "zoebyrne", "byrne.zoe", "zoe_byrne"]) assert.equal(attribution(local + "@a.com", zoe), "full_name", local);
  for (const local of ["zbyrne", "z.byrne", "zoe", "byrne"]) assert.equal(attribution(local + "@a.com", zoe), "initials", local);
  for (const local of ["info", "ada.byrne"]) assert.equal(attribution(local + "@a.com", zoe), "none", local);
  assert.equal(attribution("m@a.com", { first: "محمد", last: "السيد" }), "none");
});
test("each outcome is decided by its own evidence", () => {
  const now = "2026-12-23T00:00:00.000Z", is = (outcome, reason, ...args) => { const e = judge(ada, ...args, now); assert.deepEqual([e.outcome, e.reason], [outcome, reason]); return e; };
  assert.equal(is("verified", "published_on_company_website", site("acme.co.uk"), found("ada.byrne@acme.co.uk")).catch_all, "not_checked");
  is("candidate", "published_partial_name", site("acme.co.uk"), found("abyrne@acme.co.uk"));
  is("candidate", "pattern_guess", site("acme.co.uk"), found("ada.byrne@acme.co.uk", { verified: false, method: "pattern-only" }));
  is("candidate", "pattern_guess", site("acme.co.uk"), found("ada.byrne@acme.co.uk", { source: "local", method: "smtp" })); // a server that accepts an address proves nothing about its owner
  is("catch_all", "catch_all_domain", site("acme.co.uk", { catchAll: true }), found("ada.byrne@acme.co.uk", { verified: false }));
  is("not_found", "no_address", site("acme.co.uk"), found(null));
  is("needs_review", "company_not_confirmed", site("acme.co.uk", { title: "Northwind" }), found("ada.byrne@acme.co.uk"));
  is("needs_review", "website_unreachable", site("acme.co.uk", { hasWebsite: false }), null);
  is("unknown", "no_mail_server", site("acme.co.uk", { mx: [] }), found("ada.byrne@acme.co.uk"));
  assert.equal(is("unknown", "address_outside_company", site("acme.co.uk"), found("ada.byrne@gmail.com")).candidate, null, "a personal address is not kept");
});
test("answers that are incomplete, paid or about someone else are refused", () => {
  const stream = (...events) => events.map(e => `data: ${JSON.stringify(e)}\n\n`).join(""), row = { domain: "acme.co.uk", email: null, cost: 0 };
  assert.equal(readFound(stream({ type: "progress", row }, { type: "done" }), "acme.co.uk").email, null);
  for (const [events, error] of [[[{ type: "progress", row }], /incomplete/], [[{ type: "done" }], /incomplete/], [[{ type: "progress", row }, { type: "progress", row }, { type: "done" }], /incomplete/], [[{ type: "progress", row: { ...row, cost: 0.01 } }, { type: "done" }], /cost/], [[{ type: "progress", row: { ...row, domain: "other.com" } }, { type: "done" }], /another/]])
    assert.throws(() => readFound(stream(...events), "acme.co.uk"), error);
  for (const ip of ["10.1.2.3", "127.0.0.1", "169.254.169.254", "172.20.0.4", "::1", "fd00::1", "::ffff:192.168.1.1", "nonsense"]) assert.equal(privateAddress(ip), true, ip);
  for (const ip of ["93.184.216.34", "2606:4700::1111"]) assert.equal(privateAddress(ip), false, ip);
});

/** Linki's own database, PostgreSQL with the deployed functions, and an OpenEnrich that answers from memory. */
async function world(t, answers = {}) {
  const db = new Database(":memory:"); db.pragma("foreign_keys = ON");
  db.exec("CREATE TABLE lists (id TEXT PRIMARY KEY); CREATE TABLE companies (id TEXT PRIMARY KEY, website TEXT, domain TEXT); CREATE TABLE targets (id TEXT PRIMARY KEY, first_name TEXT, last_name TEXT, full_name TEXT, title TEXT, company TEXT, company_id TEXT, email TEXT, email_status TEXT, created_at TEXT DEFAULT (datetime('now'))); CREATE TABLE list_targets (list_id TEXT, target_id TEXT)");
  for (const sql of ENRICHMENT_TABLES) db.exec(sql);
  db.prepare("INSERT INTO lists VALUES ('uk'), ('other')").run();
  const people = [["Ada Byrne", "Acme Estates Ltd", "=HYPERLINK(\"https://x\")"], ["Zoë O'Neil", "Acme Estates Ltd", "Head, \"Sales\""], ["Omar Haddad", "Northwind Capital", "Partner"], ["Lee Fourth", "Acme Estates Ltd", "Broker"]];
  people.forEach(([name, company, title], i) => { db.prepare("INSERT INTO targets (id, full_name, title, company) VALUES (?, ?, ?, ?)").run(ids[i], name, title, company); db.prepare("INSERT INTO list_targets VALUES ('uk', ?)").run(ids[i]); });
  const pg = new PGlite(); t.after(() => pg.close());
  await pg.exec(readFileSync(new URL("./fixtures/lead-intelligence.sql", import.meta.url), "utf8"));
  await pg.query("INSERT INTO ne.projects(id, name) VALUES ($1, 'Fixture')", [PROJECT]);
  const calls = [];
  const server = http.createServer(async (req, res) => {
    let body = ""; for await (const part of req) body += part;
    const data = JSON.parse(body); calls.push([req.url, data]);
    assert.equal(req.headers.authorization, `Bearer ${TOKEN}`); assert.equal(req.headers.host, "native-openenrich.internal");
    if (answers.fail?.(req.url, data)) { res.writeHead(502).end(); return; }
    if (req.url === "/api/company") return res.end(JSON.stringify({ domain: data.domain, title: data.domain === "acme.co.uk" ? "Acme Estates" : "Parked page", mx: ["mx"], hasWebsite: true }));
    assert.equal(data.smtp, false); assert.equal(data.maxCost, 0);
    const [first, last, domain] = data.csv.split("\n")[1].split(",").map(v => v.slice(1, -1));
    const email = first === "Ada" ? "ada.byrne@acme.co.uk" : "zoneil@acme.co.uk";
    res.end(`data: ${JSON.stringify({ type: "progress", row: { name: `${first} ${last}`, domain, email, verified: true, source: "scrape", method: "scrape", cost: 0 } })}\n\ndata: ${JSON.stringify({ type: "done" })}\n\n`);
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve)); t.after(() => server.close());
  const sql = { query: (q, v) => pg.query(q, v), transaction: work => pg.transaction(tx => work({ query: (q, v) => tx.query(q, v) })) };
  const store = leadStore(sql, PROJECT);
  const w = { store, find: openEnrich({ url: `http://127.0.0.1:${server.address().port}`, token: TOKEN }), publicWebsite: async () => true, pause: async () => { await pg.query("UPDATE ne.job_items SET available_at = clock_timestamp(), lease_until = CASE WHEN lease_until IS NULL THEN NULL ELSE clock_timestamp() END"); } };
  const chosen = [{ id: ids[0], domain: "https://www.acme.co.uk/" }, { id: ids[1], domain: "acme.co.uk" }, { id: ids[2], domain: "acme.co.uk" }];
  const start = (requestKey = "11111111-1111-4111-8111-111111111111", more = {}) => startEnrichment(db, { listId: "uk", userId: "op", requestKey, chosen, scope: APPROVED, ...more });
  const count = async table => Number((await pg.query(`SELECT count(*) n FROM ne.${table}`)).rows[0].n);
  return { db, pg, store, w, calls, start, chosen, count };
}

test("three contacts end with three outcomes, the same in PostgreSQL, Linki, CSV and XLSX", async t => {
  const { db, pg, w, calls, start, count } = await world(t);
  const { id } = start(); await runEnrichment(db, id, w);
  const job = readEnrichment(db, id, "op");
  assert.equal(job.status, "done");
  assert.deepEqual(job.items.map(i => [i.target_id, i.outcome, i.email, i.evidence.candidate]), [[ids[0], "verified", "ada.byrne@acme.co.uk", "ada.byrne@acme.co.uk"], [ids[1], "candidate", null, "zoneil@acme.co.uk"], [ids[2], "needs_review", null, null]]);
  const rows = (await pg.query("SELECT l.profile_key, r.status, r.email, r.evidence->>'outcome' outcome FROM ne.enrichment_results r JOIN ne.job_items i ON i.id = r.item_id JOIN ne.leads l ON l.id = i.lead_id ORDER BY i.source_row")).rows;
  assert.deepEqual(rows.map(r => [r.profile_key.split(":")[1], r.outcome, r.email]), job.items.map(i => [i.target_id, i.outcome, i.email]));
  assert.deepEqual(db.prepare("SELECT email, email_status FROM targets ORDER BY id").all(), [{ email: "ada.byrne@acme.co.uk", email_status: "verified" }, ...Array(3).fill({ email: null, email_status: null })], "only a verified address reaches the contact");
  assert.equal((await pg.query("SELECT operational_meta FROM ne.lead_lists")).rows[0].operational_meta, null, "the other intake service leaves this list alone");
  assert.equal(calls.filter(c => c[0] === "/api/enrich").length, 2, "a person is not looked up at the wrong company");

  const table = exportRows(job.items), csv = Papa.parse(Papa.unparse({ fields: [...EXPORT_FIELDS], data: table }, { escapeFormulae: true })).data;
  assert.equal(csv[1][2], "'=HYPERLINK(\"https://x\")", "a formula in a title stays text"); assert.equal(csv[2][0], "Zoë");
  const sheet = workbook("Enrichment", [[...EXPORT_FIELDS], ...table]).toString("utf8");
  assert.deepEqual([...sheet.matchAll(/<row r="\d+">(.*?)<\/row>/g)].map(m => [...m[1].matchAll(/preserve">(.*?)<\/t>/g)].map(c => c[1].replaceAll("&quot;", '"').replaceAll("&amp;", "&"))), [[...EXPORT_FIELDS], ...table]);
  assert.doesNotMatch(sheet, /<f>/);

  // Replaying the whole job changes nothing and asks nobody again.
  const before = [calls.length, await count("enrichment_results"), await count("leads"), JSON.stringify(readEnrichment(db, id, "op"))];
  db.prepare("UPDATE enrichment_jobs SET status = 'running' WHERE id = ?").run(id); await runEnrichment(db, id, w);
  assert.deepEqual([calls.length, await count("enrichment_results"), await count("leads"), JSON.stringify(readEnrichment(db, id, "op"))], before);
});

test("a result that never reached Linki is copied later without a second lookup", async t => {
  const { db, w, calls, start } = await world(t);
  const { id } = start();
  const lost = { ...w, store: { ...w.store, results: async () => { throw new Error("connection lost"); } } };
  t.mock.method(console, "error", () => {});
  await runEnrichment(db, id, lost);
  let job = readEnrichment(db, id, "op"); assert.equal(job.status, "error"); assert.ok(job.items.every(i => i.outcome === null)); assert.doesNotMatch(job.error, /connection lost/);
  const asked = calls.length; await runEnrichment(db, id, w);
  job = readEnrichment(db, id, "op"); assert.equal(job.status, "done"); assert.equal(calls.length, asked);
  assert.deepEqual(job.items.map(i => i.outcome), ["verified", "candidate", "needs_review"]);
});

test("a contact deleted during a job does not stop the others", async t => {
  const { db, w, start, chosen } = await world(t);
  const { id } = start(); t.mock.method(console, "error", () => {});
  await runEnrichment(db, id, { ...w, store: { ...w.store, claim: async () => { throw new Error("restart"); } } });
  db.prepare("DELETE FROM targets WHERE id = ?").run(ids[1]);
  await runEnrichment(db, id, w);
  const job = readEnrichment(db, id, "op"); assert.equal(job.status, "done"); assert.deepEqual(job.items.map(i => i.outcome), ["verified", "needs_review"]);
  assert.equal(previewEnrichment(db, "uk", [chosen[2]], APPROVED)[0].problem, null);
});

test("a website name that does not exist is an answer, a broken resolver is not", async t => {
  const dns = await import("node:dns/promises"), { syncBuiltinESMExports } = await import("node:module");
  const answer = async code => { t.mock.method(dns.default, "lookup", async () => { throw Object.assign(new Error(), { code }); }); syncBuiltinESMExports(); return publicWebsite("acme.co.uk"); };
  assert.equal(await answer("ENOTFOUND"), false); await assert.rejects(() => answer("EAI_AGAIN"));
  t.mock.restoreAll(); syncBuiltinESMExports();
});

test("a lookup that keeps failing ends as failed after three attempts, and the others still finish", async t => {
  const { db, w, calls, start, count } = await world(t, { fail: (url, data) => url === "/api/enrich" && data.csv.includes("Ada") });
  const { id } = start(); await runEnrichment(db, id, w);
  assert.deepEqual(readEnrichment(db, id, "op").items.map(i => i.outcome), ["failed", "candidate", "needs_review"]);
  assert.equal(calls.filter(c => c[0] === "/api/enrich" && c[1].csv.includes("Ada")).length, 3); assert.equal(await count("processing_errors"), 3);
  assert.equal(db.prepare("SELECT email FROM targets WHERE id = ?").get(ids[0]).email, null);
});

test("two runs of one job share the work", async t => {
  const { db, w, calls, start } = await world(t);
  const { id } = start(); await Promise.all([runEnrichment(db, id, w), runEnrichment(db, id, w)]);
  assert.equal(calls.length, 5);
});

test("a website that points into a private network is not opened", async t => {
  const { db, w, calls, start } = await world(t);
  const { id } = start(); await runEnrichment(db, id, { ...w, publicWebsite: async () => false });
  assert.equal(calls.length, 0); assert.ok(readEnrichment(db, id, "op").items.every(i => i.evidence.reason === "website_unreachable"));
});

test("a suppressed address is never copied to Linki", async t => {
  const { db, pg, w, start } = await world(t);
  await pg.query("INSERT INTO ne.suppression_list(project_id, kind, value, reason_code) VALUES ($1, 'email', 'ada.byrne@acme.co.uk', 'opted_out')", [PROJECT]);
  const { id } = start(); await runEnrichment(db, id, w);
  const [first] = readEnrichment(db, id, "op").items; assert.deepEqual([first.outcome, first.email, first.evidence], ["excluded", null, null]);
  assert.equal(db.prepare("SELECT email FROM targets WHERE id = ?").get(ids[0]).email, null);
});

test("only the approved contacts of this list can be chosen, and a verified address is kept", async t => {
  const { db, start, chosen, w } = await world(t);
  const problems = (list, scope = APPROVED) => previewEnrichment(db, "uk", list, scope).map(p => p.problem);
  assert.deepEqual(problems([{ id: ids[3], domain: "acme.co.uk" }]), ["not_approved"]);
  assert.deepEqual(problems([{ id: ids[0] }, { id: ids[1], domain: "gmail.com" }]), ["no_website", "bad_website"]);
  assert.deepEqual(problems([{ id: ids[0], domain: "acme.co.uk" }], { approved: [], max: 3 }), ["not_approved"], "without three approved contacts nobody is");
  assert.throws(() => problems(ids.map(id => ({ id }))), /up to 3/); assert.throws(() => problems([]), /at least one/); assert.throws(() => problems([chosen[0], chosen[0]]), /twice/);
  assert.throws(() => previewEnrichment(db, "other", chosen, APPROVED), { status: 404 });
  assert.throws(() => start(undefined, { chosen: [{ id: ids[3], domain: "acme.co.uk" }] }), { status: 409 });
  assert.equal(db.prepare("SELECT count(*) n FROM enrichment_jobs").get().n, 0, "nothing was recorded");

  const job = start(); assert.equal(start().id, job.id, "the same request is the same job");
  assert.throws(() => start("22222222-2222-4222-8222-222222222222"), /already being looked up/);
  assert.throws(() => readEnrichment(db, job.id, "someone else"), { status: 404 });
  db.prepare("UPDATE targets SET email = 'kept@acme.co.uk', email_status = 'verified' WHERE id = ?").run(ids[0]);
  await runEnrichment(db, job.id, w);
  assert.equal(db.prepare("SELECT email FROM targets WHERE id = ?").get(ids[0]).email, "kept@acme.co.uk", "a verified address saved meanwhile is not replaced");
  assert.deepEqual(problems([chosen[0]]), ["verified"]);
  copyResults(db, job.id, []); assert.equal(readEnrichment(db, job.id, "op").status, "done");
  db.prepare("UPDATE targets SET full_name = 'Someone Else' WHERE id = ?").run(ids[1]);
  assert.deepEqual(problems([chosen[1]]), ["not_approved"], "an approved contact cannot become another person");
});
test("people without a full name do not hold up the ones who can be looked up", async t => {
  const { db } = await world(t);
  assert.deepEqual(suggestEnrichment(db, "uk", APPROVED).sort(), ids.slice(0, 3));
  db.prepare("UPDATE targets SET full_name = 'Ada' WHERE id = ?").run(ids[0]);
  assert.deepEqual(suggestEnrichment(db, "uk", { approved: null, max: 3 }).sort(), ids.slice(1));
});
