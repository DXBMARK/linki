import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { sessionStateFromInput, hasLinkedInSession } from "../lib/linkedin/session-cookies.ts";
import { pauseLeftoverWorkOnce } from "../lib/linkedin/activation.ts";

const li_at = "A".repeat(60);

test("a pasted session becomes storage state with one secure session cookie", () => {
  const state = sessionStateFromInput({ li_at: ` "${li_at}" `, document_cookie: `li_at=other; JSESSIONID="ajax:1"; bcookie=v=2&x` });
  assert.deepEqual(state.cookies.map(c => [c.name, c.value]), [["li_at", li_at], ["JSESSIONID", '"ajax:1"'], ["bcookie", "v=2&x"]]);
  assert.ok(state.cookies.every(c => c.domain === ".linkedin.com" && c.secure));
  assert.equal(state.cookies[0].httpOnly, true);
  assert.equal(hasLinkedInSession(state.cookies), true);
});
test("malformed session input is refused", () => {
  for (const input of [null, "x", {}, { li_at: 1 }, { li_at: "short" }, { li_at: li_at + "; a=b" }, { li_at: li_at + "\nx" }, { li_at, document_cookie: [] }, { li_at, document_cookie: "x".repeat(16001) }])
    assert.equal(sessionStateFromInput(input), null);
});
test("only a LinkedIn session cookie counts as signed in", () => {
  const c = (name, value, domain) => [{ name, value, domain }];
  assert.equal(hasLinkedInSession(c("li_at", "v", ".www.linkedin.com")), true);
  for (const bad of [[], c("li_at", "", ".linkedin.com"), c("li_at", "v", "linkedin.com.example"), c("bcookie", "v", ".linkedin.com")])
    assert.equal(hasLinkedInSession(bad), false);
});
test("first enabled start pauses leftover work once and keeps later operator work", () => {
  const db = new DatabaseSync(":memory:");
  db.exec(`CREATE TABLE app_settings (key TEXT PRIMARY KEY, value TEXT, updated_at TEXT);
    CREATE TABLE runs (id TEXT, status TEXT);
    CREATE TABLE list_imports (id TEXT, status TEXT, source TEXT, cancel_requested INTEGER DEFAULT 0, finished_at TEXT);
    INSERT INTO runs VALUES ('a','running'),('b','completed');
    INSERT INTO list_imports (id,status,source) VALUES ('i','scheduled','linkedin'),('j','running','apollo'),('k','done','linkedin');`);
  db.transaction = work => () => { db.exec("BEGIN"); try { const r = work(); db.exec("COMMIT"); return r; } catch (e) { db.exec("ROLLBACK"); throw e; } };
  const status = table => db.prepare(`SELECT status FROM ${table} ORDER BY id`).all().map(r => r.status);
  const first = pauseLeftoverWorkOnce(db);
  assert.equal(Number(first.paused), 1); assert.equal(Number(first.canceled), 1);
  assert.deepEqual(status("runs"), ["paused", "completed"]);
  assert.deepEqual(status("list_imports"), ["canceled", "running", "done"]);
  db.exec("UPDATE runs SET status='running' WHERE id='a'");
  assert.equal(pauseLeftoverWorkOnce(db), null);
  assert.deepEqual(status("runs"), ["running", "completed"]);
  db.close();
});
