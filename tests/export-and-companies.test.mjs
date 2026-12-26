// Exports and company links, asked from the real handlers over the real database layout with synthetic people only.
import test, { after } from "node:test"; import assert from "node:assert/strict"; import { mkdtempSync, rmSync } from "node:fs"; import { registerHooks } from "node:module"; import { tmpdir } from "node:os"; import { join } from "node:path"; import { inflateRawSync } from "node:zlib"; import Papa from "papaparse";
const root = new URL("../", import.meta.url), tmp = mkdtempSync(join(tmpdir(), "linki-export-")); process.env.LINKI_DB_PATH = join(tmp, "app.db");
const fake = code => ({ url: `data:text/javascript,${code}`, shortCircuit: true });
registerHooks({ resolve: (name, context, next) => name === "@/lib/update-check" ? fake("export const scheduleUpdateCheck=()=>{}") : name === "@/lib/operator" ? fake("export const operatorId=async()=>globalThis.__operator")
  : next(name.startsWith("@/") ? new URL(name.slice(2) + ".ts", root).href : name, context) });
const load = async path => { const m = await import(new URL(path, root)); return m.default?.default ?? m.default; };
const db = (await import(new URL("lib/db.ts", root))).getDb();
const exporter = await load("pages/api/export.ts"), links = await load("pages/api/companies/links.ts"), dashboard = await load("pages/api/dashboard/stats.ts");
const { importCsv } = await import(new URL("lib/csv-import.ts", root)), { listActivity } = await import(new URL("lib/activity.ts", root)), { fillCompanyDomains } = await import(new URL("lib/company-link.ts", root));
after(() => { db.close(); rmSync(tmp, { recursive: true, force: true }); });
globalThis.__operator = "op";

async function ask(handler, method, body, query = {}) {
  let code = 200, sent, headers = {};
  const res = { status(n) { code = n; return this; }, setHeader(k, v) { headers[k.toLowerCase()] = v; return this; }, json(x) { sent = x; return this; }, send(x) { sent = x; return this; }, end() { return this; } };
  await handler({ method, body, query, headers: {} }, res);
  return { code, sent, headers };
}
const ex = (selection, format = "csv", more = {}) => ask(exporter, "POST", { kind: "contacts", format, selection, ...more });
const csvOf = buffer => Papa.parse(buffer.toString("utf8").replace(/^\uFEFF/, ""), { header: true, skipEmptyLines: true }).data;
/** Reads the one sheet of a workbook the way a spreadsheet does: through the ZIP headers. */
function sheetOf(buffer) {
  for (let at = 0; buffer.readUInt32LE(at) === 0x04034b50;) {
    const method = buffer.readUInt16LE(at + 8), packed = buffer.readUInt32LE(at + 18), name = buffer.readUInt16LE(at + 26), start = at + 30 + name;
    const path = buffer.subarray(at + 30, start).toString(), data = buffer.subarray(start, start + packed);
    if (path === "xl/worksheets/sheet1.xml") {
      const xml = (method === 8 ? inflateRawSync(data) : data).toString("utf8");
      const plain = s => s.replaceAll("&quot;", '"').replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&");
      return [...xml.matchAll(/<row r="\d+">(.*?)<\/row>/gs)].map(m => [...m[1].matchAll(/preserve">(.*?)<\/t>/gs)].map(c => plain(c[1])));
    }
    at = start + packed;
  }
  throw new Error("no sheet");
}

const add = db.prepare("INSERT INTO targets (id, linkedin_url, sales_nav_url, first_name, last_name, full_name, title, company, location, degree, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)");
const member = db.prepare("INSERT INTO list_targets (list_id, target_id) VALUES (?, ?)");
function person(list, id, first, last, company, extra = {}) {
  add.run(id, `https://www.linkedin.com/in/demo-${id}`, `https://www.linkedin.com/sales/lead/${id},NAME`, first, last, `${first} ${last}`, extra.title ?? "Director", company, extra.location ?? "London, United Kingdom", extra.degree ?? 2, extra.at ?? "2026-12-01 10:00:00");
  if (list) member.run(list, id);
}
for (const [id, name] of [["a", "Twenty one"], ["b", "Twenty five"], ["c", "قائمة دبي"], ["t", "Mail test"]]) db.prepare("INSERT INTO lists (id, name) VALUES (?, ?)").run(id, name);
for (let i = 1; i <= 21; i++) person("a", `a${i}`, "Alice", `Number${i}`, i <= 2 ? "Northwind Ltd" : i === 3 ? "northwind  LTD." : i === 4 ? "Contoso" : i === 5 ? "Contoso LLC" : i === 6 ? "Self-employed" : i === 7 ? null : `Company ${i}`);
for (let i = 1; i <= 25; i++) person("b", `b${i}`, "Bilal", `Number${i}`, i === 1 ? "Northwind Ltd" : `Firm ${i}`);
for (let i = 1; i <= 24; i++) person("c", `c${i}`, "مريم", `رقم${i}`, `شركة ${i}`, { location: "دبي" });
person("c", "c25", "=HYPERLINK(\"x\")", "Formula", "Acme; \"Quoted\", Company", { title: "+971 not a sum" });
member.run("c", "a1"); // one person on two lists
person("t", "x1", "Test", "Person", "Our Own Company", { at: "2026-12-02 10:00:00" });
db.prepare("INSERT INTO workflows (id, name, is_test) VALUES ('w', 'Mail test', 1)").run();
db.prepare("INSERT INTO runs (id, workflow_id, list_id, status) VALUES ('r', 'w', 't', 'completed')").run();
db.prepare("UPDATE targets SET email = 'test@fixture.example', email_replied_at = '2026-12-03 10:00:00' WHERE id = 'x1'").run();
db.prepare("INSERT INTO logs (id, run_id, target_id, level, message) VALUES ('g', 'r', 'x1', 'info', 'Email sent')").run();

test("the three lists of 21, 25 and 25 people, alone and together, hold everyone once", async () => {
  for (const [lists, expected] of [[["a"], 21], [["b"], 25], [["c"], 26], [["a", "b", "c"], 71]]) {
    assert.equal((await ex({ scope: "lists", lists }, "count")).sent.records, expected);
    const csv = csvOf((await ex({ scope: "lists", lists })).sent);
    assert.equal(csv.length, expected); assert.equal(new Set(csv.map(r => r["Sales Nav URL"])).size, expected);
  }
  const both = csvOf((await ex({ scope: "lists", lists: ["a", "c"] })).sent).find(r => r["Full name"] === "Alice Number1");
  assert.equal(both["Source lists"], "Twenty one; قائمة دبي");
});

test("CSV and Excel hold the same values, keep Arabic, and never a formula", async () => {
  const csvFile = (await ex({ scope: "lists", lists: ["c"] })).sent, sheet = sheetOf((await ex({ scope: "lists", lists: ["c"] }, "xlsx")).sent);
  assert.equal(csvFile.subarray(0, 3).toString("hex"), "efbbbf", "Excel needs the mark to read Arabic");
  const csv = Papa.parse(csvFile.toString("utf8").slice(1), { skipEmptyLines: true }).data;
  assert.deepEqual(csv.map(r => r.map(c => c.replace(/^'(?=[=+\-@])/, ""))), sheet);
  assert.ok(csv.some(r => r[0].startsWith("'=HYPERLINK")) && csv.some(r => r[3] === "'+971 not a sum"));
  assert.ok(sheet.some(r => r[1] === "مريم") && sheet.some(r => r[4] === 'Acme; "Quoted", Company'));
  const row = Object.fromEntries(sheet[0].map((h, i) => [h, sheet.find(r => r[0] === "مريم رقم1")[i]]));
  const stored = db.prepare("SELECT * FROM targets WHERE id = 'c1'").get();
  assert.deepEqual([row.Title, row.Company, row.Location, row["LinkedIn URL"], row["Sales Nav URL"], row["Connection status"], row.Degree, row.Email, row["Email status"], row["Imported (UTC)"], row["Test record"]],
    [stored.title, stored.company, stored.location, stored.linkedin_url, stored.sales_nav_url, "Not contacted", "2", "", "", stored.created_at, "No"]);
});

test("a downloaded CSV can be imported again without doubling anybody", async () => {
  const before = db.prepare("SELECT count(*) n FROM targets").get().n;
  const result = importCsv(db, "b", (await ex({ scope: "lists", lists: ["b"] })).sent.toString("utf8"));
  assert.deepEqual(result, { imported: 0, updated: 0, skipped: 25, errors: [] });
  assert.equal(db.prepare("SELECT count(*) n FROM targets").get().n, before);
});

test("selected, filtered across pages and everything give what they say, with test contacts only on request", async () => {
  assert.equal((await ex({ scope: "selected", ids: ["a1", "a1", "b2", "missing"] }, "count")).sent.records, 2);
  assert.equal((await ex({ scope: "filtered", search: "Alice" }, "count")).sent.records, 21);
  assert.equal((await ex({ scope: "filtered", search: "Number1", list_id: "b" }, "count")).sent.records, 11);
  assert.equal((await ex({ scope: "filtered", filters: [{ id: "0", field: "company", op: "contains", value: "Firm" }] }, "count")).sent.records, 24);
  assert.equal((await ex({ scope: "all" }, "count")).sent.records, 71);
  assert.equal((await ex({ scope: "all" }, "count", { includeTest: true })).sent.records, 72);
  const own = csvOf((await ex({ scope: "lists", lists: ["t"] })).sent);
  assert.deepEqual(own.map(r => r["Test record"]), ["Yes"], "the test list itself is exported when it is chosen");
});

test("only a signed-in operator exports, and Activity records counts without names", async () => {
  globalThis.__operator = null;
  assert.equal((await ex({ scope: "all" })).code, 403);
  globalThis.__operator = "op";
  for (const bad of [{ scope: "selected", ids: "a1" }, { scope: "everything" }, { scope: "filtered", filters: [{ field: 1 }] }]) assert.equal((await ex(bad)).code, 400);
  assert.equal((await ask(exporter, "GET")).code, 405);
  const record = listActivity(db, "op").find(a => a.kind === "export");
  assert.ok(record.counts.records > 0 && record.about.startsWith("Contacts, "));
  assert.doesNotMatch(JSON.stringify(db.prepare("SELECT * FROM data_exports").all()), /Alice|مريم|fixture\.example/);
  assert.equal(listActivity(db, "somebody else").filter(a => a.kind === "export").length, 0);
});

test("test data stays out of the Dashboard and its records stay where they are", async () => {
  const { totals } = (await ask(dashboard, "GET")).sent;
  assert.deepEqual([totals.total_targets, totals.emails_sent, totals.email_replies], [71, 0, 0]);
  db.prepare("UPDATE workflows SET is_test = 0").run();
  const counted = (await ask(dashboard, "GET")).sent.totals;
  assert.deepEqual([counted.total_targets, counted.emails_sent, counted.email_replies], [72, 1, 1]);
  db.prepare("UPDATE workflows SET is_test = 1").run();
  assert.equal(db.prepare("SELECT count(*) n FROM logs").get().n, 1);
});

const linked = () => db.prepare("SELECT id, company_id FROM targets ORDER BY id").all();
const companies = () => db.prepare("SELECT * FROM companies ORDER BY id").all();

test("the preview changes nothing, linking can be undone exactly, and doubtful names are left to a person", async () => {
  db.prepare("INSERT INTO companies (id, name, domain, notes) VALUES ('own', 'Firm 2', 'firm-two.example', 'entered by hand')").run();
  const before = [linked(), companies()];
  const { plan } = (await ask(links, "GET")).sent;
  assert.deepEqual([linked(), companies()], before, "a preview writes nothing");
  const by = Object.fromEntries(plan.companies.map(c => [c.name, c]));
  assert.equal(by["Northwind Ltd"].action, "create"); assert.equal(by["Northwind Ltd"].contacts.length, 4, "one company for every spelling that differs only in case, spacing and dots");
  assert.deepEqual([by.Contoso.action, by["Contoso LLC"].action, by["Self-employed"].action], ["review", "review", "review"]);
  assert.deepEqual([by["Firm 2"].action, by["Firm 2"].company_id], ["link", "own"]);
  assert.ok(!plan.companies.some(c => c.name === "Our Own Company"), "test contacts make no companies");
  assert.equal(plan.no_company, 1);

  const { batch } = (await ask(links, "POST", { action: "apply" })).sent;
  assert.equal(batch.linked, plan.link); assert.equal(batch.created, plan.create);
  assert.equal(new Set(companies().map(c => c.name.toLowerCase())).size, companies().length, "no company twice");
  assert.equal(companies().find(c => c.id === "own").notes, "entered by hand");
  assert.equal((await ask(links, "GET")).sent.plan.link, 0, "nothing is linked a second time");

  const sheet = sheetOf((await ask(exporter, "POST", { kind: "companies", format: "xlsx", selection: { scope: "selected", ids: ["own"] } })).sent);
  assert.deepEqual([sheet[1][0], sheet[1][1], sheet[1][11], sheet[1][12]], ["Firm 2", "firm-two.example", "1", "Bilal Number2"]);
  assert.equal(csvOf((await ex({ scope: "selected", ids: ["b2"] })).sent)[0]["Company domain"], "firm-two.example");

  const undone = (await ask(links, "POST", { action: "undo", batch_id: batch.id })).sent;
  assert.equal(undone.unlinked, batch.linked); assert.equal(undone.removed, batch.created);
  assert.deepEqual([linked(), companies()], before, "as it was before");
  assert.equal((await ask(links, "POST", { action: "undo", batch_id: batch.id })).code, 404);
});

test("a company somebody has worked on since stays when the step is undone", async () => {
  const { batch } = (await ask(links, "POST", { action: "apply" })).sent;
  db.prepare("UPDATE companies SET notes = 'worked on' WHERE name = 'Northwind Ltd'").run();
  const undone = (await ask(links, "POST", { action: "undo", batch_id: batch.id })).sent;
  assert.equal(undone.kept, 1);
  assert.ok(companies().some(c => c.notes === "worked on"));
  assert.equal(db.prepare("SELECT count(*) n FROM targets WHERE company_id IS NOT NULL").get().n, 0);
});

test("new contacts are linked as they arrive, older ones are not touched", () => {
  const before = db.prepare("SELECT count(*) n FROM targets WHERE company_id IS NOT NULL").get().n;
  importCsv(db, "a", "linkedin_url,first_name,last_name,company\nhttps://www.linkedin.com/in/demo-new,New,Person,Fresh Company\n");
  const added = db.prepare("SELECT t.company_id, c.name FROM targets t JOIN companies c ON c.id = t.company_id WHERE t.linkedin_url LIKE '%demo-new'").get();
  assert.equal(added.name, "Fresh Company");
  assert.equal(db.prepare("SELECT count(*) n FROM targets WHERE company_id IS NOT NULL").get().n, before + 1);
});

test("a website an email lookup confirmed fills an empty domain and never replaces one", () => {
  db.prepare("INSERT INTO enrichment_jobs (id, list_id, user_id, request_key) VALUES ('j', 'b', 'op', 'k')").run();
  const item = db.prepare("INSERT INTO enrichment_items (job_id, target_id, first_name, last_name, company, domain, website, outcome, evidence) VALUES ('j', ?, 'B', 'N', ?, ?, ?, 'candidate', ?)");
  item.run("b2", "Firm 2", "other.example", JSON.stringify({ status: "found", domain: "other.example" }), "{}");
  item.run("b9", "Fresh Company", "fresh.example", JSON.stringify({ status: "found", domain: "fresh.example" }), JSON.stringify({ candidate: "new.person@fresh.example", checked_at: "2026-12-20T10:00:00Z", detail: { discovery: "pattern", published_on: "https://fresh.example/team" } }));
  assert.equal(fillCompanyDomains(db), 1);
  assert.equal(db.prepare("SELECT domain FROM companies WHERE name = 'Fresh Company'").get().domain, "fresh.example");
  assert.equal(db.prepare("SELECT domain FROM companies WHERE id = 'own'").get().domain, "firm-two.example");
});

test("candidate addresses are in their own columns, for the operator who looked them up", async () => {
  const mine = csvOf((await ex({ scope: "selected", ids: ["b9"] })).sent)[0];
  assert.deepEqual([mine.Email, mine["Candidate email 1"], mine["Candidate email 2"], mine["Enrichment source"], mine["Enrichment evidence"]],
    ["", "new.person@fresh.example", "", "Email lookup: Guess from the usual pattern", "https://fresh.example/team"]);
  globalThis.__operator = "somebody else";
  assert.equal(csvOf((await ex({ scope: "selected", ids: ["b9"] })).sent)[0]["Candidate email 1"], "");
  globalThis.__operator = "op";
});

test("one file holds 20,000 records, and one more is refused with a way forward", async t => {
  db.prepare("INSERT INTO lists (id, name) VALUES ('big', 'Big')").run();
  db.transaction(() => { for (let i = 0; i < 20_000; i++) person("big", `z${i}`, "Zed", `N${i}`, null, { at: "2026-11-01 10:00:00" }); })();
  for (const format of ["csv", "xlsx"]) {
    const began = performance.now(), { code, sent } = await ex({ scope: "lists", lists: ["big"] }, format);
    assert.equal(code, 200);
    assert.equal(format === "csv" ? csvOf(sent).length : sheetOf(sent).length - 1, 20_000);
    t.diagnostic(`${format}: ${(sent.length / 1e6).toFixed(1)} MB in ${((performance.now() - began) / 1000).toFixed(1)} s`);
  }
  person("big", "z-over", "Zed", "Over", null);
  const over = await ex({ scope: "lists", lists: ["big"] });
  assert.equal(over.code, 413); assert.match(over.sent.error, /20,000/);
});
