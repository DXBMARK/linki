// Accounts and their protection, the keys of outside services, companies, templates, copies of campaigns and the film files.
// The database is this test's own. Apollo is a stand-in on fetch: nothing connects anywhere.
import test, { after, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { PassThrough } from "node:stream";

const root = new URL("../", import.meta.url), tmp = mkdtempSync(join(tmpdir(), "linki-accounts-"));
Object.assign(process.env, { LINKI_DB_PATH: join(tmp, "app.db"), NEXTAUTH_SECRET: "accounts-test-secret-0123456789012345", NEXTAUTH_URL: "https://linki.example.invalid/leadops/linki/api/auth", LINKI_DEPLOYMENT_PROFILE: "normal", LINKI_PROVIDERS: "enabled", AUTH_PASSWORD: "invite-of-the-server" });
delete process.env.LINKI_PILOT; delete process.env.LINKI_GUIDES_DIR;
registerHooks({ resolve(name, context, next) {
  if (name.startsWith("@/") && !["@/lib/rate-limit", "@/lib/update-check"].includes(name)) { const file = name.slice(2); if (file.endsWith(".json")) return { url: "data:text/javascript," + encodeURIComponent("export default " + readFileSync(new URL(file, root), "utf8")), shortCircuit: true }; return next(new URL(file.endsWith(".ts") ? file : file + ".ts", root).href, context); }
  // The limit on attempts has its own tests. Here it would stop the later ones.
  if (name === "@/lib/rate-limit") return { url: "data:text/javascript,export const isRateLimited = () => false, clearAttempts = () => {};", shortCircuit: true };
  // It asks GitHub for the newest version and keeps a timer.
  if (name === "@/lib/update-check") return { url: "data:text/javascript,export const scheduleUpdateCheck = () => {};", shortCircuit: true };
  if (name === "next-auth/jwt") return { url: "data:text/javascript,export const getToken = async () => globalThis.signedIn ? { sub: globalThis.signedIn } : null;", shortCircuit: true };
  return next(name, context);
} });
let db, accounts, apollo, guides, template, domain, routes;
const realFetch = globalThis.fetch, asked = [];
let answer = () => Response.json({ healthy: true, is_logged_in: true });
before(async () => {
  globalThis.fetch = async (url, init = {}) => { asked.push({ url: new URL(url), init }); const res = answer(new URL(url), init); if (res instanceof Error) throw res; return res; };
  const load = async path => { const m = await import(new URL(path, root)); return m.default?.default ?? m.default; };
  db = (await import(new URL("lib/db.ts", root))).getDb();
  accounts = await import(new URL("lib/accounts.ts", root)); apollo = await import(new URL("lib/apollo.ts", root)); guides = await import(new URL("lib/guides.ts", root));
  template = await import(new URL("lib/template.ts", root)); domain = (await import(new URL("lib/company-domain.ts", root))).companyDomain;
  routes = { signup: await load("pages/api/auth/signup.ts"), integrations: await load("pages/api/integrations/index.ts"), enrich: await load("pages/api/lists/[id]/apollo-enrich.ts"), companies: await load("pages/api/companies/index.ts"), company: await load("pages/api/companies/[id].ts"), target: await load("pages/api/targets/[id].ts"), templates: await load("pages/api/templates/index.ts"), template: await load("pages/api/templates/[id].ts"), copy: await load("pages/api/workflows/[id]/duplicate.ts"), film: await load("pages/api/guides/[file].ts"), films: await load("pages/api/guides/index.ts"), people: await load("pages/api/settings/people.ts") };
});
after(() => { globalThis.fetch = realFetch; db?.close(); rmSync(tmp, { recursive: true, force: true }); });
beforeEach(() => { asked.length = 0; answer = () => Response.json({ healthy: true, is_logged_in: true }); db.prepare("DELETE FROM integrations").run(); });
let visitor = 0;
const call = async (route, method, { query = {}, body, headers = {} } = {}) => {
  let status = 200, sent; const res = { status(s) { status = s; return res; }, json(b) { sent = b; return res; }, end() { return res; }, setHeader() {} };
  await routes[route]({ method, query, body, headers: { "x-forwarded-for": `192.0.2.${++visitor % 250}`, ...headers }, cookies: {}, socket: {} }, res);
  return { status, body: sent };
};
const signup = (email, password, inviteCode) => call("signup", "POST", { body: { email, password, inviteCode } });

test("a setup link makes one administrator, once, and the script prints a working one", async () => {
  const link = execFileSync(process.execPath, [fileURLToPath(new URL("scripts/account-link.mjs", root)), "admin", "--owner-agreed"], { env: process.env, encoding: "utf8" }).trim();
  assert.match(link, /^https:\/\/linki\.example\.invalid\/leadops\/linki\/login#setup=[A-Za-z0-9_-]{43}$/);
  const token = link.split("#setup=")[1];
  assert.equal(db.prepare("SELECT count(*) n FROM account_links WHERE token_hash = ? OR token_hash LIKE ?").get(token, token + "%").n, 0, "the code itself is not kept");
  assert.equal((await signup("maker@example.invalid", "too short", token)).status, 400); assert.equal(db.prepare("SELECT count(*) n FROM users").get().n, 0, "a refused password does not use the link up");
  assert.equal((await signup(" Maker@Example.invalid ", "a long enough password", token)).status, 201);
  assert.deepEqual(db.prepare("SELECT email, role FROM users").get(), { email: "maker@example.invalid", role: "admin" });
  assert.equal((await signup("second@example.invalid", "a long enough password", token)).status, 403, "it works once");
});
test("the database protects the administrator from everyone, and an owner cannot become one", async () => {
  const run = sql => () => db.prepare(sql).run();
  for (const sql of ["DELETE FROM users WHERE role = 'admin'", "UPDATE users SET role = 'owner' WHERE role = 'admin'", "UPDATE users SET email = 'x@example.invalid' WHERE role = 'admin'", "UPDATE users SET id = 'x' WHERE role = 'admin'"]) assert.throws(run(sql), /protected/, sql);
  assert.throws(run("INSERT INTO users (id, email, password_hash, role) VALUES ('me', 'me@example.invalid', 'x', 'admin')"), /setup link only/);
  assert.equal((await signup("owner@example.invalid", "a long enough password", accounts.createAccountLink(db, "owner"))).status, 201);
  assert.throws(run("UPDATE users SET role = 'admin' WHERE role = 'owner'"), /setup link only/);
  run("UPDATE users SET password_hash = 'changed' WHERE role = 'admin'")(); // the holder can still change the password
  assert.deepEqual((await call("people", "GET")).body.people.map(p => [p.email, p.role, p.you]), [["maker@example.invalid", "admin", false], ["owner@example.invalid", "owner", false]]);
});
test("a link replaces a forgotten password of the same kind of account only, and ends after a day", async () => {
  assert.equal((await signup("owner@example.invalid", "a long enough password", accounts.createAccountLink(db, "admin"))).status, 409);
  const before = db.prepare("SELECT id, password_hash FROM users WHERE role = 'admin'").get();
  assert.equal((await signup("maker@example.invalid", "another long password", accounts.createAccountLink(db, "admin"))).body.result, "password_changed");
  const now = db.prepare("SELECT id, password_hash FROM users WHERE role = 'admin'").get(); assert.equal(now.id, before.id); assert.notEqual(now.password_hash, before.password_hash);
  const late = accounts.createAccountLink(db, "owner"); db.prepare("UPDATE account_links SET expires_at = datetime('now', '-1 minute') WHERE used_at IS NULL").run();
  assert.equal((await signup("late@example.invalid", "a long enough password", late)).status, 403);
});
const tool = (...args) => spawnSync(process.execPath, [fileURLToPath(new URL("scripts/account-link.mjs", root)), ...args], { env: process.env, encoding: "utf8" });
test("only the newest link works, all can be cancelled, and an administrator needs the owner's word", async () => {
  const refused = tool("admin"); assert.equal(refused.status, 1); assert.match(refused.stderr, /--owner-agreed/); assert.equal(refused.stdout, "");
  const [first, second] = [1, 2].map(() => tool("owner").stdout.trim().split("#setup=")[1]); assert.equal(accounts.isAccountLink(db, first), false, "the earlier link is dead"); assert.equal(accounts.isAccountLink(db, second), true);
  const admin = accounts.createAccountLink(db, "admin"); assert.equal(accounts.isAccountLink(db, second), true, "a link of the other role is left alone");
  assert.match(tool("list").stdout, /owner\towner@example\.invalid[\s\S]*Open links: 2/); assert.match(tool("cancel").stdout, /useless: 2/);
  for (const token of [first, second, admin]) assert.equal((await signup("new@example.invalid", "a long enough password", token)).status, 403);
});
test("a new password, a removed account and an order to sign out end every sign-in", async () => {
  const { sessionIsCurrent } = await import(new URL("lib/session.ts", root)), who = () => db.prepare("SELECT id sub, session_version v FROM users WHERE email = 'owner@example.invalid'").get();
  let here = who(); assert.equal(sessionIsCurrent(here), true); assert.equal(sessionIsCurrent({ sub: here.sub }), true, "who was signed in before this version stays signed in");
  assert.equal((await signup("owner@example.invalid", "a different long password", accounts.createAccountLink(db, "owner"))).body.result, "password_changed");
  assert.equal(sessionIsCurrent(here), false, "a forgotten password that was replaced"); assert.equal(sessionIsCurrent({ sub: here.sub }), false);
  here = who(); assert.equal(sessionIsCurrent(here), true); assert.equal(tool("sign-out", "Owner@example.invalid").status, 0); assert.equal(sessionIsCurrent(here), false); assert.equal(tool("sign-out", "nobody@example.invalid").status, 1);
  here = who(); db.prepare("INSERT INTO users (id, email, password_hash) VALUES ('gone', 'gone@example.invalid', 'x')").run(); assert.equal(sessionIsCurrent({ sub: "gone", v: 1 }), true); db.prepare("DELETE FROM users WHERE id = 'gone'").run();
  assert.equal(sessionIsCurrent({ sub: "gone", v: 1 }), false, "a removed account");
  for (const odd of [null, {}, { sub: "" }, { sub: 5 }, { sub: here.sub, v: String(here.v) }]) assert.equal(sessionIsCurrent(odd), false, JSON.stringify(odd));
  assert.equal(sessionIsCurrent(here), true);
});
test("a new installation is empty, and anything left over is named", () => {
  const check = path => spawnSync(process.execPath, [fileURLToPath(new URL("scripts/install-check.mjs", root)), "--new"], { env: { ...process.env, LINKI_DB_PATH: path }, encoding: "utf8" });
  const used = check(process.env.LINKI_DB_PATH); assert.equal(used.status, 1); assert.match(used.stderr, /already holds: accounts, administrators, openLinks/); assert.ok(!/@/.test(used.stdout + used.stderr), "counts only");
  // The same tables without a row, as a new server has them.
  const fresh = join(tmp, "fresh.db"), copy = new db.constructor(fresh); for (const { sql } of db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all()) copy.exec(sql); copy.close();
  const empty = check(fresh); assert.equal(empty.status, 0, empty.stderr); assert.ok(Object.values(JSON.parse(empty.stdout)).every(n => n === 0));
});
test("the invite code of the server still makes an owner, never an administrator", async () => {
  assert.equal((await signup("Guest@example.invalid", "12345678", "wrong")).status, 403);
  assert.equal((await signup("Guest@example.invalid", "12345678", "invite-of-the-server")).status, 201);
  assert.equal(db.prepare("SELECT role FROM users WHERE email = 'guest@example.invalid'").get().role, "owner");
  for (const body of [{ email: { a: 1 }, password: "x", inviteCode: "x" }, { email: "a@b.c", password: ["x"], inviteCode: "x" }, { email: "no address", password: "12345678", inviteCode: "invite-of-the-server" }]) assert.equal((await call("signup", "POST", { body })).status, 400);
});

const saved = () => db.prepare("SELECT api_key, checked_at, problem FROM integrations WHERE key = 'apollo'").get();
const save = api_key => call("integrations", "POST", { body: { key: "apollo", api_key } });
test("an Apollo key is kept only after Apollo confirmed it", async () => {
  answer = () => Response.json({ healthy: true, is_logged_in: false });
  const refused = await save("wrong-key"); assert.equal(refused.status, 400); assert.match(refused.body.error, /did not accept this key/); assert.equal(saved(), undefined);
  answer = () => Response.json({ error_details: { code: "AUTH.AUTHENTICATION.API_KEY_INVALID" } }, { status: 401 }); assert.equal((await save("wrong-key")).status, 400);
  answer = () => new TypeError("no network"); assert.equal((await save("some-key")).status, 502); assert.equal(saved(), undefined, "no answer is not a yes");
  answer = () => Response.json({ healthy: true, is_logged_in: true }); assert.equal((await save("  right-key-4f2a ")).status, 200);
  assert.equal(asked.at(-1).url.href, "https://api.apollo.io/api/v1/auth/health"); assert.equal(asked.at(-1).init.headers["x-api-key"], "right-key-4f2a");
  assert.ok(saved().checked_at); assert.ok(!saved().api_key.includes("right-key"), "kept encrypted");
  const [shown] = (await call("integrations", "GET")).body; assert.equal(shown.api_key_masked, "••••••••4f2a"); assert.ok(!JSON.stringify(shown).includes("right-key"));
  answer = () => Response.json({}, { status: 401 }); assert.equal((await call("integrations", "PATCH", { body: { key: "apollo" } })).status, 400); assert.equal(saved().problem, "key");
  answer = () => Response.json({ is_logged_in: true }); assert.equal((await call("integrations", "PATCH", { body: { key: "apollo" } })).status, 200); assert.equal(saved().problem, null);
  assert.equal((await call("integrations", "POST", { body: { key: "something-else", api_key: "x" } })).status, 400);
});
test("a server with providers turned off asks nobody", async () => {
  process.env.LINKI_PROVIDERS = "off"; try { assert.equal((await save("right-key")).status, 403); assert.equal(asked.length, 0); assert.equal(saved(), undefined); } finally { process.env.LINKI_PROVIDERS = "enabled"; }
});
test("only a person Apollo does not know counts as not found; everything else stops and stays open", async () => {
  await save("right-key");
  db.prepare("INSERT INTO lists (id, name) VALUES ('l', 'L')").run();
  for (const id of ["p1", "p2", "p3"]) { db.prepare("INSERT INTO targets (id, linkedin_url, full_name) VALUES (?, ?, ?)").run(id, `https://www.linkedin.com/in/${id}`, id); db.prepare("INSERT INTO list_targets (list_id, target_id) VALUES ('l', ?)").run(id); }
  const looked = () => db.prepare("SELECT id FROM targets WHERE apollo_enriched_at IS NOT NULL ORDER BY id").all().map(r => r.id), enrich = () => call("enrich", "POST", { query: { id: "l" }, body: {} });
  for (const [status, words] of [[401, /refused the API key/], [403, /not allowed/], [429, /request limit/], [402, /no credits/], [500, /could not be reached/]]) {
    asked.length = 0; answer = () => Response.json({}, { status }); const res = await enrich();
    assert.equal(res.status, 502); assert.match(res.body.error, words); assert.equal(asked.length, 1, "it does not go on asking"); assert.deepEqual(looked(), []);
  }
  assert.equal(saved().problem, "key", "the screen shows the refused key");
  answer = url => { const who = url.searchParams.get("linkedin_url"); return who.endsWith("p1") ? Response.json({ person: null }) : who.endsWith("p2") ? Response.json({}, { status: 422 }) : Response.json({ person: { id: "a3", email: "p3@acme.example", linkedin_url: "http://www.linkedin.com/in/p1", organization: { name: "Acme", primary_domain: "www.Acme.example" } } }); };
  assert.deepEqual((await enrich()).body, { enriched: 1, notFound: 1, skipped: 1, total: 3 });
  assert.deepEqual(looked(), ["p1", "p3"]);
  assert.equal(asked.at(-1).init.method, "POST"); assert.equal(asked.at(-1).init.body, undefined, "the facts travel as query parameters, as Apollo documents them");
  const p3 = db.prepare("SELECT t.email, t.linkedin_url, c.domain FROM targets t JOIN companies c ON c.id = t.company_id WHERE t.id = 'p3'").get();
  assert.deepEqual(p3, { email: "p3@acme.example", linkedin_url: "https://www.linkedin.com/in/p3", domain: "acme.example" }, "a profile address is kept, and never one of another contact");
});

test("a company keeps one form of its domain and its people can be linked by hand", async () => {
  for (const [typed, kept] of [["https://www.Acme.co.uk/about?x=1", "acme.co.uk"], ["acme.com.", "acme.com"], ["info@acme.com", "acme.com"], ["bücher.example", "bücher.example"], ["acme", null], ["http://", null], ["1.2.3.4", null], ["a b.com", null], [5, null], ["", null]]) assert.equal(domain(typed), kept, String(typed));
  const made = await call("companies", "POST", { body: { name: " Northwind ", domain: "https://www.Northwind.example/" } });
  assert.equal(made.status, 201); assert.equal(made.body.name, "Northwind"); assert.equal(made.body.domain, "northwind.example");
  assert.equal((await call("companies", "POST", { body: { name: "Again", domain: "northwind.example" } })).status, 409); assert.equal((await call("companies", "POST", { body: { name: "Bad", domain: "not a domain" } })).status, 400); assert.equal((await call("companies", "POST", { body: { name: "  " } })).status, 400);
  assert.equal((await call("company", "PUT", { query: { id: made.body.id }, body: { name: "Northwind", domain: "northwind.example" } })).status, 200, "its own domain is not a duplicate");
  const link = company_id => call("target", "PATCH", { query: { id: "p1" }, body: { company_id } });
  assert.equal((await link(made.body.id)).body.company, "Northwind", "an empty name is filled"); assert.equal((await link("gone")).status, 404); assert.equal((await link(["x"])).status, 404);
  assert.equal(db.prepare("SELECT company_id c FROM targets WHERE id = 'p1'").get().c, made.body.id);
  assert.equal((await link(null)).body.company_id, null); assert.equal(db.prepare("SELECT company c FROM targets WHERE id = 'p1'").get().c, "Northwind", "unlinking keeps the words on the contact");
});
test("a template with a field Linki does not know is not saved, and one in use is not deleted", async () => {
  assert.deepEqual(template.unknownVariables("{{first_name}} {{ Anrede }} {{Full_Name}}"), []); assert.deepEqual(template.unknownVariables("{{firstname}} {{first name}} {{}}", null), ["{{firstname}}", "{{first name}}", "{{}}"]);
  const bad = await call("templates", "POST", { body: { name: "T", body: "Hi {{frist_name}}" } }); assert.equal(bad.status, 400); assert.match(bad.body.error, /\{\{frist_name\}\}/);
  const made = await call("templates", "POST", { body: { name: "T", body: "Hi {{first_name}} in {{location}}" } }); assert.equal(made.status, 201);
  assert.equal((await call("template", "PUT", { query: { id: made.body.id }, body: { body: "{{nope}}" } })).status, 400);
  db.prepare("INSERT INTO workflows (id, name) VALUES ('w', 'Spring')").run();
  db.prepare("INSERT INTO workflow_steps (id, workflow_id, step_order, track, step_type, email_subject, email_signature) VALUES ('s', 'w', 1, 'email', 'email', 'Hello', 'Best, A')").run(); db.prepare("INSERT INTO workflow_step_templates (step_id, template_id) VALUES ('s', ?)").run(made.body.id);
  const kept = await call("template", "DELETE", { query: { id: made.body.id } }); assert.equal(kept.status, 409); assert.match(kept.body.error, /Spring/);
});
test("a copied campaign keeps the track, the signature and the templates of its steps", async () => {
  const { id } = (await call("copy", "POST", { query: { id: "w" } })).body;
  const step = db.prepare("SELECT id, track, step_type, email_subject, email_signature FROM workflow_steps WHERE workflow_id = ?").get(id);
  assert.deepEqual({ ...step, id: 0 }, { id: 0, track: "email", step_type: "email", email_subject: "Hello", email_signature: "Best, A" });
  assert.equal(db.prepare("SELECT count(*) n FROM workflow_step_templates WHERE step_id = ?").get(step.id).n, 1);
});

test("films are sent in parts, and no other file can be named", async () => {
  const name = "05-Build-a-Campaign.mp4", bytes = Buffer.alloc(guides.GUIDE_PART + 1000, 7);
  assert.deepEqual((await call("films", "GET")).body, { available: [] }, "a server without films is not an error");
  mkdirSync(join(tmp, "guides")); writeFileSync(join(tmp, "guides", name), bytes); writeFileSync(join(tmp, "guides", "private.mp4"), "x");
  assert.deepEqual((await call("films", "GET")).body, { available: ["05-Build-a-Campaign"] });
  const get = async (file, range) => { const res = new PassThrough(), head = {}, got = []; Object.assign(res, { statusCode: 200, setHeader: (k, v) => { head[k.toLowerCase()] = v; }, status(s) { res.statusCode = s; return res; }, json() { res.end(); return res; } }); res.on("data", d => got.push(d)); await routes.film({ method: "GET", query: { file }, headers: range ? { range } : {} }, res); return { status: res.statusCode, head, size: Buffer.concat(got).length }; };
  const first = await get(name, "bytes=0-"); assert.equal(first.status, 206); assert.equal(first.size, guides.GUIDE_PART); assert.equal(first.head["content-range"], `bytes 0-${guides.GUIDE_PART - 1}/${bytes.length}`);
  const rest = await get(name, `bytes=${guides.GUIDE_PART}-`); assert.equal(rest.size, 1000); const tail = await get(name, "bytes=-10"); assert.equal(tail.size, 10);
  const whole = await get(name); assert.equal(whole.status, 200); assert.equal(whole.size, bytes.length);
  for (const range of [`bytes=${bytes.length}-`, "bytes=5-2", "bytes=-", "pages=1-2"]) assert.equal((await get(name, range)).status, 416, range);
  for (const file of ["private.mp4", "../app.db", "..%2fapp.db", "05-Build-a-Campaign.mp4/", ["05-Build-a-Campaign.mp4", "x"], "01-Getting-Started-and-Email.mp4"]) assert.equal((await get(file)).status, 404, String(file));
});

test("the account link command is part of the image", () => {
  const kept = readFileSync(new URL("../.dockerignore", import.meta.url), "utf8").split(/\r?\n/);
  assert.ok(kept.indexOf("!scripts/account-link.mjs") > kept.indexOf("scripts/*"), "scripts/* leaves the command out of the image");
});

test("the account link command says what is missing when there is no database", () => {
  const r = spawnSync(process.execPath, [fileURLToPath(new URL("scripts/account-link.mjs", root)), "admin", "--owner-agreed"], { encoding: "utf8", env: { ...process.env, LINKI_DB_PATH: join(tmp, "none.db"), LINKI_WAIT_SECONDS: "0" } });
  assert.equal(r.status, 1); assert.match(r.stderr, /No Linki database at .*none\.db/); assert.equal(r.stdout, "");
});
