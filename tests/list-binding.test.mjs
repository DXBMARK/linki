// Lists without a LinkedIn account: what their own records say, and that looking at them changes nothing. All names are invented.
import test from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { unboundLists } from "../lib/list-binding.ts";

const link = n => `https://www.linkedin.com/sales/lists/people/700000000000000000${n}`;
function world() {
  const db = new Database(":memory:");
  db.exec(`CREATE TABLE accounts (id TEXT PRIMARY KEY, name TEXT); CREATE TABLE lists (id TEXT PRIMARY KEY, name TEXT, sales_nav_url TEXT, account_id TEXT, created_at TEXT); CREATE TABLE list_targets (list_id TEXT, target_id TEXT);
    CREATE TABLE list_imports (list_id TEXT, account_id TEXT, status TEXT, source TEXT, started_at TEXT, finished_at TEXT); CREATE TABLE browser_jobs (list_id TEXT, account_id TEXT, status TEXT, started_at TEXT, finished_at TEXT);
    INSERT INTO accounts VALUES ('a', 'Only Profile'); INSERT INTO lists VALUES ('one', 'North', '${link(1)}', NULL, '2026-01-01'), ('two', 'South', '${link(2)}', NULL, '2026-01-02'), ('own', 'Linked', '${link(3)}', 'a', '2026-01-03');
    INSERT INTO list_targets VALUES ('one', 'p1'), ('one', 'p2'), ('two', 'p3'), ('own', 'p4')`);
  const read = (list, account, status = "done", at = "2026-02-01 10:00:00") => db.prepare("INSERT INTO list_imports VALUES (?, ?, ?, 'browser', ?, ?)").run(list, account, status, at, at);
  return { db, read, one: () => unboundLists(db).find(l => l.id === "one") };
}
test("the only profile is not suggested just because it is the only one", () => {
  const { db, read, one } = world(); read("one", null);
  assert.deepEqual(unboundLists(db).map(l => [l.name, l.members, l.proposed]), [["North", 2, null], ["South", 1, null]]);
  assert.match(one().reason, /Nothing recorded/); assert.equal(one().last_read_at, "2026-02-01 10:00:00"); assert.deepEqual(one().conflicts, []);
  read("one", "a", "error"); assert.equal(one().proposed, null, "a read that failed proves nothing"); assert.match(one().reason, /did not finish/);
});
test("an account is suggested only by a completed read, with what would change", () => {
  const { read, one } = world(); read("one", "a");
  assert.deepEqual(one().proposed, { id: "a", name: "Only Profile", lists_now: 1, lists_after: 2 });
});
test("records that disagree, a list used twice and shared people are named", () => {
  const { db, read, one } = world(); read("one", "a"); read("one", "gone");
  assert.equal(one().proposed, null); assert.match(one().conflicts[0], /more than one account/);
  db.exec(`UPDATE lists SET sales_nav_url = '${link(3)}?x=1' WHERE id = 'one'; INSERT INTO list_targets VALUES ('two', 'p1')`);
  assert.deepEqual(one().conflicts.slice(1), ["Linked already uses the same LinkedIn list.", "1 of its people are also in another list."]);
});
test("looking changes nothing", () => {
  const { db, read } = world(); read("one", "a"); const before = db.serialize(); db.pragma("query_only = ON"); unboundLists(db); assert.ok(db.serialize().equals(before));
});
test("a list made by hand or from a file is not missing a LinkedIn account", () => {
  const { db } = world(); db.exec("INSERT INTO lists VALUES ('file', 'From a file', NULL, NULL, '2026-01-04')");
  assert.deepEqual(unboundLists(db).map(l => l.name), ["North", "South"]);
});
