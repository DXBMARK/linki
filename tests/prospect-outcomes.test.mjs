// The campaign page's outcomes, asked from the real handlers over the real database layout: an answer is a result, never a failure.
import test, { after } from "node:test"; import assert from "node:assert/strict"; import { mkdtempSync, rmSync } from "node:fs"; import { registerHooks } from "node:module"; import { tmpdir } from "node:os"; import { join } from "node:path";
const root = new URL("../", import.meta.url), tmp = mkdtempSync(join(tmpdir(), "linki-outcomes-")); process.env.LINKI_DB_PATH = join(tmp, "app.db");
registerHooks({ resolve: (name, context, next) => name === "@/lib/update-check" ? { url: "data:text/javascript,export const scheduleUpdateCheck=()=>{}", shortCircuit: true } : next(name.startsWith("@/") ? new URL(name.slice(2) + ".ts", root).href : name, context) });
const load = async path => { const m = await import(new URL(path, root)); return m.default?.default ?? m.default; }, db = (await import(new URL("lib/db.ts", root))).getDb(), stats = await load("pages/api/workflows/[id]/stats.ts"), people = await load("pages/api/workflows/[id]/prospects.ts");
after(() => { db.close(); rmSync(tmp, { recursive: true, force: true }); });
db.prepare("INSERT INTO workflows (id, name) VALUES ('w', 'W')").run(); db.prepare("INSERT INTO lists (id, name) VALUES ('l', 'L')").run(); db.prepare("INSERT INTO runs (id, workflow_id, list_id, status) VALUES ('r', 'w', 'l', 'running')").run();
for (const [id, state, why] of [["answered", "skipped", "Lead replied"], ["bounced", "skipped", "Email bounced — invalid address"], ["broken", "failed", "Refused"], ["finished", "completed", null], ["waiting", "in_progress", null]]) {
  db.prepare("INSERT INTO targets (id, linkedin_url, full_name, email) VALUES (?, ?, ?, 'x@fixture.example')").run(id, `https://www.linkedin.com/in/demo-${id}`, id); db.prepare("INSERT INTO run_profiles (id, run_id, target_id) VALUES (?, 'r', ?)").run(`p-${id}`, id);
  db.prepare("INSERT INTO run_profile_tracks (id, run_profile_id, track, state, error_message) VALUES (?, ?, 'email', ?, ?)").run(`t-${id}`, `p-${id}`, state, why);
}
const ask = (handler, query = {}) => { let body, code = 200; handler({ method: "GET", query: { id: "w", ...query } }, { status(n) { code = n; return this; }, setHeader() { return this; }, json(x) { body = x; return this; }, end() { return this; } }); assert.equal(code, 200, JSON.stringify(body)); return body; };
const named = state => ask(people, { state }).prospects.map(p => p.full_name).sort();
test("somebody who answered is counted as replied and not among the failed", () => {
  const { total_prospects, active_prospects, completed_prospects, failed_prospects, replied_prospects } = ask(stats);
  assert.deepEqual({ total_prospects, active_prospects, completed_prospects, failed_prospects, replied_prospects }, { total_prospects: 5, active_prospects: 1, completed_prospects: 1, failed_prospects: 2, replied_prospects: 1 });
});
test("each outcome lists exactly the people it counts", () => { assert.deepEqual(named("replied"), ["answered"]); assert.deepEqual(named("failed,skipped"), ["bounced", "broken"]); assert.deepEqual(named("completed"), ["finished"]); });
