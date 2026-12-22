import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { sessionStateFromInput, hasLinkedInSession, scopeSessionCookies } from "../lib/linkedin/session-cookies.ts";
import { pauseLeftoverWorkOnce } from "../lib/linkedin/activation.ts";
import { insertProfiles, saveBrowserImport } from "../lib/linkedin/lead-store.ts";
import { readBrowserImport } from "../lib/linkedin/browser-leads.ts";
import { salesNavPlace } from "../lib/linkedin/scraper.ts";

const li_at = "A".repeat(60);

test("a pasted session becomes storage state with one secure session cookie", () => {
  const state = sessionStateFromInput({ li_at: ` "${li_at}" `, document_cookie: `li_at=other; JSESSIONID="ajax:1"; bcookie=v=2&x` });
  assert.deepEqual(state.cookies.map(c => [c.name, c.value]), [["li_at", li_at], ["JSESSIONID", '"ajax:1"'], ["bcookie", "v=2&x"]]);
  assert.ok(state.cookies.every(c => c.secure));
  assert.deepEqual(state.cookies.map(c => c.domain), [".www.linkedin.com", ".www.linkedin.com", ".linkedin.com"]);
  assert.equal(state.cookies[0].httpOnly, true);
  assert.equal(hasLinkedInSession(state.cookies), true);
});
test("sessions saved on the parent domain move to the domain LinkedIn uses", () => {
  const c = (name, domain, value = "old") => ({ name, domain, value });
  const { cookies, origins } = scopeSessionCookies({ origins: [], cookies: [c("li_at", ".linkedin.com"), c("JSESSIONID", ".linkedin.com"), c("JSESSIONID", ".www.linkedin.com", "new"), c("bcookie", ".linkedin.com")] });
  assert.deepEqual(cookies, [c("li_at", ".www.linkedin.com"), c("JSESSIONID", ".www.linkedin.com", "new"), c("bcookie", ".linkedin.com")]);
  assert.deepEqual(origins, []);
  assert.deepEqual(scopeSessionCookies({}), {});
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
test("a lead keeps one record when its Sales Navigator link changes between imports", () => {
  const db = new DatabaseSync(":memory:");
  const cols = "first_name,last_name,full_name,title,company,location,degree,object_urn,summary,open_link,company_industry,company_location,tenure_months,spotlight_badges";
  db.exec(`CREATE TABLE targets (id TEXT PRIMARY KEY, linkedin_url TEXT UNIQUE, sales_nav_url TEXT, ${cols});
    CREATE TABLE list_targets (list_id TEXT, target_id TEXT, PRIMARY KEY (list_id, target_id));`);
  db.transaction = work => () => { db.exec("BEGIN"); try { const r = work(); db.exec("COMMIT"); return r; } catch (e) { db.exec("ROLLBACK"); throw e; } };
  const lead = (id, token, title) => ({ ...Object.fromEntries(["firstName", "lastName", "company", "location", "degree", "objectUrn", "summary", "companyIndustry", "companyLocation", "tenureMonths", "spotlightBadges"].map(k => [k, null])),
    linkedinUrl: null, salesNavUrl: `https://www.linkedin.com/sales/lead/${id},NAME_SEARCH,${token}`, fullName: id, title, openLink: false });
  db.exec("INSERT INTO targets (id, linkedin_url, sales_nav_url, full_name) VALUES ('csv','https://www.linkedin.com/in/ACw_1','https://www.linkedin.com/sales/lead/ACw_1,NAME_SEARCH,old','A')");
  assert.deepEqual(insertProfiles(db, "l", [lead("ACw_1", "t1", "Director"), lead("ACwX1", "t1", "Agent")]), { imported: 2, skipped: 0 });
  assert.deepEqual(insertProfiles(db, "l", [lead("ACw_1", "t2", "CEO"), lead("ACwX1", "t2", "Agent")]), { imported: 0, skipped: 2 });
  assert.deepEqual(db.prepare("SELECT id, title, linkedin_url u FROM targets WHERE id = 'csv'").all().map(r => ({ ...r })), [{ id: "csv", title: "CEO", u: "https://www.linkedin.com/in/ACw_1" }]);
  assert.equal(db.prepare("SELECT count(*) n FROM targets").get().n, 2);
  db.close();
});
const LIST = "https://www.linkedin.com/sales/lists/people/7000000000000000001";
const row = { url: "https://www.linkedin.com/sales/lead/ACw_1,NAME_SEARCH,new", name: "Amina Al Fixture", title: "Owner", company: null, location: "London", degree: 2 };
test("leads read by the browser update known contacts without erasing stored details", () => {
  const db = new DatabaseSync(":memory:");
  const cols = "first_name,last_name,full_name,title,company,location,degree,object_urn,summary,open_link,company_industry,company_location,tenure_months,spotlight_badges";
  db.exec(`CREATE TABLE lists (id TEXT PRIMARY KEY, sales_nav_url TEXT); INSERT INTO lists VALUES ('l', NULL);
    CREATE TABLE targets (id TEXT PRIMARY KEY, linkedin_url TEXT UNIQUE, sales_nav_url TEXT, ${cols});
    CREATE TABLE list_targets (list_id TEXT, target_id TEXT, PRIMARY KEY (list_id, target_id));
    CREATE TABLE list_imports (id TEXT, list_id TEXT, sales_nav_url TEXT, status TEXT, page, total_pages, count, total, imported, skipped, error TEXT, source TEXT, finished_at TEXT);
    INSERT INTO targets (id, linkedin_url, sales_nav_url, full_name, company, summary, object_urn, open_link)
      VALUES ('known','https://www.linkedin.com/in/ACw_1','https://www.linkedin.com/sales/lead/ACw_1,NAME_SEARCH,old','A','Fixture Ltd','About','urn:1',1);`);
  db.transaction = work => () => { db.exec("SAVEPOINT s"); try { const r = work(); db.exec("RELEASE s"); return r; } catch (e) { db.exec("ROLLBACK TO s; RELEASE s"); throw e; } };
  const leads = [row, { ...row, url: "https://www.linkedin.com/sales/lead/ACw_2,NAME_SEARCH,new", name: "Mono" }];
  const { imported, skipped } = saveBrowserImport(db, "l", readBrowserImport({ url: LIST, page: 1, total: 2, leads }));
  assert.deepEqual([imported, skipped], [2, 0]);
  assert.deepEqual({ ...db.prepare("SELECT full_name f, last_name l, title t, company c, summary s, object_urn u, open_link o, degree d FROM targets WHERE id = 'known'").get() },
    { f: "Amina Al Fixture", l: "Al Fixture", t: "Owner", c: "Fixture Ltd", s: "About", u: "urn:1", o: 1, d: 2 });
  saveBrowserImport(db, "l", readBrowserImport({ url: LIST, page: 1, total: 2, leads: [], error: "LinkedIn is signed out" }));
  assert.deepEqual(db.prepare("SELECT status, count, imported, error, source FROM list_imports ORDER BY rowid").all().map(r => ({ ...r })),
    [{ status: "done", count: 2, imported: 2, error: null, source: "browser" }, { status: "error", count: 0, imported: 0, error: "LinkedIn is signed out", source: "browser" }]);
  db.close();
});
test("browser imports accept only plain lead rows from a lead list", () => {
  const body = { url: LIST, page: 1, total: 1, leads: [row] };
  assert.equal(readBrowserImport(body).profiles.length, 1);
  for (const change of [{ url: "https://www.linkedin.com/in/a" }, { url: LIST + " x" }, { page: -1 }, { total: "1" }, { leads: [] }, { leads: "x" }, { leads: Array(1001).fill(row) }, { error: "x".repeat(501) },
    ...[{ url: "javascript:alert(1)" }, { url: "https://evil.example/sales/lead/ACw_1,NAME_SEARCH,x" }, { url: row.url + "?a=1" }, { name: " " }, { name: 1 }, { title: "x".repeat(501) }, { company: {} }, { degree: 4 }].map(bad => ({ leads: [{ ...row, ...bad }] }))])
    assert.equal(readBrowserImport({ ...body, ...change }), null, JSON.stringify(change).slice(0, 80));
  for (const input of [null, "x", {}, { ...body, leads: [null] }]) assert.equal(readBrowserImport(input), null);
});
test("contract selection is not mistaken for a signed-out page", () => {
  for (const [url, place] of [["https://www.linkedin.com/sales/contract-chooser?accountId=1", "chooser"], ["https://www.linkedin.com/sales/login", "sign-in"],
    ["https://www.linkedin.com/uas/login?x", "sign-in"], ["https://www.linkedin.com/checkpoint/lg", "sign-in"], ["https://www.linkedin.com/sales/lists/people/1", "sales"],
    ["chrome-error://chromewebdata/", "failed"], ["https://www.linkedin.com.example/sales/login", "other"], ["not a url", "other"]]) assert.equal(salesNavPlace(url), place, url);
});
