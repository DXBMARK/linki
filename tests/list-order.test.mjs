// People imported in the same second keep the order of their file: on the list, in its CSV and when Linki proposes whom to look up.
import test from "node:test"; import assert from "node:assert/strict"; import { readFileSync } from "node:fs"; import { DatabaseSync } from "node:sqlite"; import { registerHooks } from "node:module";
const db = new DatabaseSync(":memory:"); globalThis.__listOrderDb = db;
const hook = registerHooks({ resolve(s, c, next) {
  if (s === "@/lib/db") return { url: "data:text/javascript,export const getDb=()=>globalThis.__listOrderDb", shortCircuit: true };
  if (s === "@/lib/list-order") return { url: new URL("../lib/list-order.ts", import.meta.url).href, shortCircuit: true };
  if (s === "@/lib/operator-local") return { url: "data:text/javascript,export const operatorOnly=h=>h,signedReference=()=>null", shortCircuit: true };
  return next(s, c);
} });
const page = (await import("../pages/api/lists/[id]/index.ts")).default, file = (await import("../pages/api/lists/[id]/export-csv.ts")).default, { suggestEnrichment } = await import("../lib/openenrich/jobs.ts"); hook.deregister();
const fields = ["linkedin_url", "sales_nav_url", "email", "first_name", "last_name", "full_name", "title", "company", "location", "city", "country", "phone", "headline", "summary", "notes", "created_at"];
db.exec(`CREATE TABLE lists(id TEXT PRIMARY KEY, name TEXT); CREATE TABLE targets(id TEXT PRIMARY KEY, ${fields.join(",")}); CREATE TABLE list_targets(list_id TEXT, target_id TEXT, PRIMARY KEY(list_id, target_id)); CREATE TABLE enrichment_items(target_id TEXT); INSERT INTO lists VALUES ('l', 'L')`);
// The ids are random in Linki; here they run against the order of the file.
const people = [["9", "Amelia Hart", "10:00:00"], ["5", "Daniel Okoro", "10:00:00"], ["1", "Sofia Lindqvist", "10:00:00"], ["7", "Newer Person", "11:00:00"]], wanted = ["Newer Person", "Amelia Hart", "Daniel Okoro", "Sofia Lindqvist"];
for (const [id, name, at] of people) { const [a, b] = name.split(" "); db.prepare("INSERT INTO targets(id, first_name, last_name, full_name, created_at) VALUES (?,?,?,?,?)").run(id, a, b, name, `2026-12-26 ${at}`); db.prepare("INSERT INTO list_targets VALUES ('l', ?)").run(id); }
const ask = handler => { let body; const res = { status() { return this; }, setHeader() { return this; }, json(x) { body = x; return this; }, send(x) { body = x; return this; }, end(x) { body ??= x; return this; } }; handler({ method: "GET", query: { id: "l" } }, res); return body; };
test("the list shows the newest import first and keeps the order of the file", () => assert.deepEqual(ask(page).targets.map(t => t.full_name), wanted));
test("the CSV of the list has the same order", () => { const text = String(ask(file)); assert.deepEqual(wanted.map(n => text.indexOf(n.split(" ")[0])).every((at, i, all) => at > 0 && (!i || at > all[i - 1])), true, text); });
test("the people proposed for a lookup have the same order", () => assert.deepEqual(suggestEnrichment(db, "l", { approved: null, max: 9 }), ["7", "9", "5", "1"]));
// The page that opens a list, and the campaign that takes its people, read them with their own queries.
for (const [what, path, rule] of [["the page of the list", "../pages/lists/[id].tsx", /WHERE lt\.list_id = \? \$\{LIST_ORDER\}`/], ["the start of a campaign", "../pages/api/runs/index.ts", /WHERE lt\.list_id = \? \$\{LIST_ORDER\}`/], ["the people of a campaign", "../pages/api/runs/[id]/index.ts", /ORDER BY rp\.rowid\$\{pageClause\}/]])
  test(`${what} keeps the same order`, () => assert.match(readFileSync(new URL(path, import.meta.url), "utf8"), rule));
