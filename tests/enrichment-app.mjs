// The built Linki application, PostgreSQL with the deployed Lead Intelligence functions, and an OpenEnrich fixture:
// select three contacts, preview, look up, reload, export, and refuse everyone else. Every person and address is invented.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import Database from "better-sqlite3";
import bcrypt from "bcryptjs";
import Papa from "papaparse";
import { chromium } from "playwright";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";

const tmp = await mkdtemp(join(tmpdir(), "linki-enrichment-")), dbPath = join(tmp, "app.db");
const port = 3974, pgPort = 3975, finderPort = 3976, sitePort = 3977, root = process.env.LINKI_BASE_PATH ?? "/leadops/linki", base = `http://127.0.0.1:${port}${root}`; // the path the application was built for
const email = "operator@example.invalid", secondEmail = "second@example.invalid", password = randomBytes(24).toString("hex"), secret = randomBytes(32).toString("hex"), token = randomBytes(32).toString("hex");
const PROJECT = "00000000-0000-4000-8000-00000000000a", ids = [1, 2, 3, 4].map(n => `00000000-0000-4000-8000-00000000010${n}`);
const slow = Number(process.env.SLOW_MS ?? 1_500), lookups = [];
let app, browser, sockets, finder, sites, log = "", asked = 0, down = true, finderStatus = 200, holding = false;
const pg = new PGlite();
try {
  await pg.exec(await readFile(new URL("./fixtures/lead-intelligence.sql", import.meta.url), "utf8"));
  await pg.query("INSERT INTO ne.projects(id, name) VALUES ($1, 'Fixture')", [PROJECT]);
  sockets = new PGLiteSocketServer({ db: pg, host: "127.0.0.1", port: pgPort, maxConnections: 5 }); await sockets.start();
  finder = http.createServer(async (req, res) => {
    let body = ""; for await (const part of req) body += part;
    // As the private entry does: only the working requests, only with the key.
    if (req.method !== "POST" || req.headers.authorization !== `Bearer ${token}`) return res.writeHead(401).end();
    if (req.url === "/api/verify") { assert.equal(body, "{}", "no address is handed over"); return res.writeHead(finderStatus).end(); }
    const data = JSON.parse(body);
    if (req.url === "/api/company") return res.end(JSON.stringify({ domain: data.domain, title: "Acme Estates | London", mx: ["mx.acme"], hasWebsite: true }));
    asked++; lookups.push(data.csv);
    if (asked === 1 || holding) await wait(slow); // longer than any request may take on the way to the browser, when SLOW_MS says so
    const [first, last, domain] = data.csv.split("\n")[1].split(",").map(v => v.slice(1, -1));
    const row = { name: `${first} ${last}`, domain, email: first === "Ada" ? "ada.byrne@acme.co.uk" : "zoneil@acme.co.uk", verified: true, source: "scrape", method: "scrape", cost: 0 };
    res.end(`data: ${JSON.stringify({ type: "progress", row })}\n\ndata: ${JSON.stringify({ type: "done" })}\n\n`);
  });
  await new Promise(resolve => finder.listen(finderPort, "127.0.0.1", resolve));
  const team = "<h1>Our team</h1><p>Ada Byrne</p><p>Investment Director</p><p>abyrne@acme.co.uk</p><p>Somebody Else</p><p>zoneil@acme.co.uk</p><footer>© Acme Estates Ltd, London. info@acme.co.uk</footer>";
  sites = http.createServer((req, res) => {
    const page = req.headers.host === "acmeestates.co.uk" && req.url === "/" ? null : ["acme.co.uk", "www.acme.co.uk"].includes(req.headers.host) ? { "/": '<title>Acme Estates | London</title><a href="/team">Team</a>', "/team": team }[req.url] : undefined;
    if (page === null) return res.writeHead(301, { location: "https://www.acme.co.uk/" }).end();
    res.writeHead(page ? 200 : 404, { "content-type": "text/html" }).end(page ?? "");
  });
  await new Promise(resolve => sites.listen(sitePort, "127.0.0.1", resolve));

  const seed = new Database(dbPath);
  seed.exec("CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL, created_at TEXT DEFAULT (datetime('now')))");
  [email, secondEmail].forEach((user, i) => seed.prepare("INSERT INTO users(id,email,password_hash) VALUES(?,?,?)").run(`user-${i}`, user, bcrypt.hashSync(password, 10)));
  seed.close();
  // No name is resolved outside this machine: every website "is" a public address.
  const dns = join(tmp, "dns.cjs"); await writeFile(dns, `require('node:dns/promises').lookup = async name => { if (/^(?:www\\.)?(?:acme|old-name|acmeestates)\\.co\\.uk$/.test(name)) return [{ address: '93.184.216.34', family: 4 }]; throw Object.assign(new Error('no such name'), { code: 'ENOTFOUND' }); };
    // Company websites are answered by the fixture. Nothing leaves this machine.
    const http = require('node:http'), https = require('node:https'), real = http.request, outside = url => url instanceof URL && url.hostname !== '127.0.0.1';
    const local = (url, options, done) => real({ hostname: '127.0.0.1', port: ${sitePort}, path: url.pathname, headers: { host: url.hostname }, signal: options.signal }, done);
    https.request = (url, options, done) => { if (outside(url)) return local(url, options, done); throw new Error('no outside connections in this test'); };
    http.request = (url, options, done) => outside(url) ? local(url, options, done) : real(url, options, done);`);
  const boot = async (more = {}) => {
  app = spawn(process.execPath, ["--require", dns, "node_modules/next/dist/bin/next", "start", "--hostname", "127.0.0.1", "--port", String(port)], {
    env: { PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: "production", NODE_OPTIONS: `--require ${dns}`, LINKI_BASE_PATH: root, LINKI_DEPLOYMENT_PROFILE: "normal", LINKI_PILOT: "enabled", LINKI_LINKEDIN_AUTOMATION: "enabled", LINKI_DB_PATH: dbPath, NEXTAUTH_URL: base + "/api/auth", NEXTAUTH_SECRET: secret, NEXT_TELEMETRY_DISABLED: "1", APP_VERSION: "dev",
      LINKI_OPENENRICH_URL: `http://127.0.0.1:${finderPort}`, LINKI_OPENENRICH_TOKEN: token, LINKI_LEADS_DB_HOST: "127.0.0.1", PGPORT: String(pgPort), LINKI_LEADS_DB_NAME: "postgres", LINKI_LEADS_DB_USER: "postgres", LINKI_LEADS_DB_PASSWORD: "fixture", LINKI_LEADS_PROJECT: PROJECT, LINKI_ENRICH_APPROVED: ids.slice(0, 3).join(","), ...more },
    stdio: ["ignore", "pipe", "pipe"],
  });
  for (const stream of [app.stdout, app.stderr]) stream.on("data", data => { log = (log + data).slice(-3500); });
  down = true;
  for (let i = 0; i < 60 && down && app.exitCode === null; i++) { down = await fetch(`${base}/api/auth/csrf`, { signal: AbortSignal.timeout(800) }).then(r => !r.ok, () => true); if (down) await wait(300); }
  assert.ok(!down, "built app reached auth endpoint");
  };
  await boot();
  await fetch(`${base}/api/lists`); // opens the database once, so its tables exist

  browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } : {});
  const session = async user => {
    const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
    await page.route(url => url.hostname !== "127.0.0.1", route => route.abort());
    page.setDefaultTimeout(15_000);
    await page.goto(base + "/login");
    await page.getByPlaceholder("you@example.com", { exact: true }).fill(user); await page.getByPlaceholder("Your password", { exact: true }).fill(password);
    await Promise.all([page.waitForURL(url => !url.pathname.endsWith("/login")), page.locator("button[type=submit]").click()]);
    return page;
  };
  const page = await session(email);
  const shot = async name => { if (process.env.SCREENSHOTS) for (const width of [1280, 390]) { await page.setViewportSize({ width, height: 900 }); await wait(150); await page.screenshot({ path: join(process.env.SCREENSHOTS, `enrich-${name}-${width}.png`) }); } await page.setViewportSize({ width: 1280, height: 900 }); };
  const call = (who, path, body) => who.evaluate(async ([url, body]) => { const res = await fetch(url, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : undefined); return { status: res.status, body: await res.json().catch(() => null) }; }, [`${base}/api${path}`, body]);
  await call(page, "/lists");
  const db = new Database(dbPath);
  db.prepare("INSERT INTO lists (id, name) VALUES ('uk', 'UK investors (demo)')").run();
  [["Ada Byrne", "Investment Director", "Acme Estates Ltd"], ["Zoë O'Neil", "=1+1", "Acme Estates Ltd"], ["Omar Haddad", "Partner", "Northwind Capital"], ["Lee Fourth", "Broker", "Acme Estates Ltd"]].forEach(([name, title, company], i) => {
    db.prepare("INSERT INTO targets (id, linkedin_url, full_name, title, company, location) VALUES (?, ?, ?, ?, ?, 'London, England, United Kingdom')").run(ids[i], `https://www.linkedin.com/in/demo-${i}`, name, title, company); db.prepare("INSERT INTO list_targets (list_id, target_id) VALUES ('uk', ?)").run(ids[i]);
  });

  await page.goto(base + "/setup"); await page.getByText("3 contacts are approved for a lookup.").waitFor();
  await page.goto(base + "/lists/uk");
  const choose = async names => { for (const name of names) await page.getByRole("checkbox", { name: `Select ${name}` }).check(); await page.getByRole("button", { name: `Find emails for ${names.length}`, exact: true }).click(); };
  await choose(["Lee Fourth"]); await page.getByText("Not one of the contacts approved for a lookup.").waitFor();
  assert.ok(await page.getByRole("dialog").getByRole("button", { name: /^Find/ }).isDisabled(), "a contact outside the pilot cannot be started"); await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
  // Who is suggested is asked at that moment, not remembered from when the page was opened.
  db.prepare("DELETE FROM list_targets WHERE target_id = ?").run(ids[2]);
  await page.getByRole("checkbox", { name: "Select Lee Fourth" }).uncheck(); await page.getByRole("button", { name: "Find emails", exact: true }).click();
  await page.getByRole("dialog").getByText("Ada Byrne").waitFor(); assert.equal(await page.getByRole("dialog").getByText("Omar Haddad").count(), 0); await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
  db.prepare("INSERT INTO list_targets (list_id, target_id) VALUES ('uk', ?)").run(ids[2]);
  // From the dashboard in one step: whoever may be looked up is already chosen, and a reload does not open it again.
  await page.goto(base + "/lists/uk"); await page.goto(base + "/"); await page.getByRole("link", { name: /^Find emails for/ }).click();
  await page.getByRole("dialog").getByText("Ada Byrne").waitFor(); assert.equal(await page.getByRole("dialog").getByText("Lee Fourth").count(), 0);
  await page.waitForURL(url => url.pathname.endsWith("/lists/uk") && url.search === "");
  const websites = page.getByRole("dialog").getByLabel("Company website"); await websites.nth(2).waitFor(); assert.equal(await websites.count(), 3);
  assert.equal(await page.getByText("Linki looks for it when empty").count(), 3); assert.ok(await page.getByRole("button", { name: "Find 3 addresses" }).isEnabled(), "a website is not needed to start");
  await websites.nth(0).fill("https://www.old-name.co.uk/team"); await websites.nth(1).fill("");
  await page.getByRole("dialog").getByText("Nobody is contacted").click(); await page.getByRole("button", { name: "Find 3 addresses" }).waitFor();
  await websites.nth(0).fill("https://www.acme.co.uk/team"); // corrected after the check: the correction is what counts
  await shot("dialog");
  assert.equal(db.prepare("SELECT count(*) n FROM enrichment_jobs").get().n, 0, "the preview stores nothing"); assert.equal(asked, 0);
  const began = performance.now(); const [answer] = await Promise.all([page.waitForResponse(r => r.request().method() === "POST" && r.url().endsWith("/enrichment") && r.status() === 202), page.getByRole("button", { name: "Find 3 addresses" }).click()]);
  assert.ok(answer.ok()); console.log("ok start acknowledged in", Math.round(performance.now() - began), "ms");
  // The answer to the start got lost, so the browser sends it again while the first lookup is still under way.
  const start = answer.request().postDataJSON(), { job: { id: first } } = await answer.json();
  for (let i = 0; i < 2; i++) { const again = await call(page, "/lists/uk/enrichment", start); assert.ok(again.status < 300); assert.equal(again.body.job.id, first, "the same job, not a second one"); }
  const asking = performance.now(), during = await call(page, `/enrichment/${first}`); assert.equal(during.status, 200); assert.notEqual(during.body.job.status, "done", "still working"); assert.ok(performance.now() - asking < 2_000, "the status answers at once meanwhile");
  assert.equal(db.prepare("SELECT count(*) n FROM enrichment_jobs").get().n, 1); console.log(`ok a repeated start and a status request during a lookup of ${slow / 1000} s`);
  const card = page.getByRole("region", { name: "Email finder" });
  await card.getByText("Email finder finished").waitFor({ timeout: 40_000 + slow });
  assert.deepEqual((await card.locator("dl").first().locator("div").allInnerTexts()).map(t => t.replace(/\s+/g, " ").split(" ").sort().join(" ")), ["1 Confirmed emails work", "1 Needs review", "1 Candidates", "3 Checked", "0 No address found"].map(t => t.split(" ").sort().join(" ")).sort((a, b) => ["Checked", "Confirmed", "Candidates", "Needs", "No"].findIndex(k => a.includes(k)) - ["Checked", "Confirmed", "Candidates", "Needs", "No"].findIndex(k => b.includes(k))));
  const seen = async () => { await card.getByRole("listitem").nth(2).waitFor(); return (await card.getByRole("listitem").allInnerTexts()).map(t => t.replace(/\s+/g, " ")); };
  const shown = await seen();
  assert.match(shown[0], /Ada Byrne.*Confirmed abyrne@acme\.co\.uk/); assert.match(shown[1], /Zoë O'Neil.*Acme Estates Ltd, acme\.co\.uk.*Candidate zoneil@acme\.co\.uk/, "the website was found from the company's name"); assert.match(shown[2], /Omar Haddad.*Needs review No website could be tied to Northwind Capital/);
  await card.getByText("Evidence", { exact: true }).first().click(); await card.getByText("The website shows it is theirs").waitFor(); assert.equal(await card.getByRole("link", { name: "acme.co.uk/team" }).first().getAttribute("href"), "https://acme.co.uk/team"); await card.getByText("Investment Director", { exact: true }).waitFor();
  await card.getByText("Evidence", { exact: true }).first().click();
  await page.reload(); assert.deepEqual(await seen(), shown, "the same after a reload");
  await shot("results");
  await page.getByRole("button", { name: "Find emails", exact: true }).click(); await page.getByText("Nobody in this list is waiting for a lookup.").waitFor();
  assert.equal(await page.getByRole("dialog").count(), 0, "the pilot contacts are not looked up again by accident");
  console.log("ok three outcomes, kept after a reload");

  const id = db.prepare("SELECT id FROM enrichment_jobs").get().id;
  const file = async format => { const [download] = await Promise.all([page.waitForEvent("download"), card.getByRole("link", { name: format.toUpperCase() }).click()]); return readFile(await download.path()); };
  const csv = Papa.parse((await file("csv")).toString("utf8").replace(/^\uFEFF/, "")).data;
  const sheet = [...(await file("xlsx")).toString("utf8").matchAll(/<row r="\d+">(.*?)<\/row>/g)].map(m => [...m[1].matchAll(/preserve">(.*?)<\/t>/g)].map(c => c[1]));
  assert.deepEqual(csv.map(r => r.map(c => c === "'=1+1" ? "=1+1" : c)), sheet, "CSV and XLSX agree"); assert.equal(csv[2][2], "'=1+1", "a formula stays text in CSV");
  assert.deepEqual(csv.slice(1).map(r => [r[0], r[5], r[6], r[7]]), [["Ada", "Confirmed", "abyrne@acme.co.uk", ""], ["Zoë", "Candidate", "", "zoneil@acme.co.uk"], ["Omar", "Needs review", "", ""]]);
  const stored = (await pg.query("SELECT r.email, r.evidence->>'outcome' outcome FROM ne.enrichment_results r JOIN ne.job_items i ON i.id = r.item_id ORDER BY i.source_row")).rows;
  assert.deepEqual(stored, [{ email: "abyrne@acme.co.uk", outcome: "verified" }, { email: null, outcome: "candidate" }, { email: null, outcome: "needs_review" }]);
  assert.deepEqual(db.prepare("SELECT email, email_status FROM targets ORDER BY id").all().map(r => r.email), ["abyrne@acme.co.uk", null, null, null]);
  // Looking again at who is still open: the same page shows it, and the first result stays in the activity.
  await card.getByRole("button", { name: "Check 2 again" }).click(); await page.getByRole("dialog").getByText("Omar Haddad").waitFor(); assert.equal(await page.getByRole("dialog").getByText("Ada Byrne").count(), 0); await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
  assert.equal(new Set(lookups).size, lookups.length, "nobody was looked up twice"); assert.equal((await pg.query("SELECT count(*)::int n FROM ne.enrichment_results")).rows[0].n, 3);
  console.log("ok page, PostgreSQL, Linki, CSV and XLSX agree");

  // Without the extension the page has to load again. The open step and the pasted link are still there afterwards.
  await page.goto(base + "/lists/uk?do=import"); await page.getByRole("button", { name: /^Sales Navigator lead list/ }).click();
  const link = page.getByPlaceholder("https://www.linkedin.com/sales/lists/people/..."); await link.fill("https://www.linkedin.com/sales/lists/people/123");
  await Promise.all([page.waitForEvent("load"), page.getByRole("button", { name: "reload this page" }).click()]);
  await link.waitFor(); assert.equal(await link.inputValue(), "https://www.linkedin.com/sales/lists/people/123");
  await page.reload(); await page.getByRole("button", { name: "Import", exact: true }).waitFor(); assert.equal(await link.count(), 0, "only once");
  await page.goto(base + "/lists?do=new"); await page.waitForURL(url => url.search === ""); console.log("ok an open step survives the reload the extension needs");

  const calls = asked, contacts = ids.slice(0, 3).map(target => ({ id: target, domain: "acme.co.uk" }));
  assert.equal((await call(page, `/enrichment/${id}`, {})).body.job.status, "done"); assert.equal(asked, calls, "opening a finished job looks nobody up again");
  assert.equal((await call(page, "/lists/uk/enrichment", { action: "start", request_key: id, contacts })).status, 409, "a verified contact is not looked up again");
  assert.equal((await call(page, "/lists/uk/enrichment", { action: "start", request_key: "33333333-3333-4333-8333-333333333333", contacts: [{ id: ids[3], domain: "acme.co.uk" }] })).status, 409);
  assert.equal((await call(page, "/lists/uk/enrichment", { action: "preview", contacts: [...contacts, { id: ids[3] }] })).status, 400);
  const second = await session(secondEmail);
  assert.equal((await call(second, `/enrichment/${id}`)).status, 404); assert.equal((await call(second, `/enrichment/${id}/export?format=csv`)).status, 404); assert.equal((await call(second, "/lists/uk/enrichment")).body.job, null);
  for (const path of [`/enrichment/${id}`, `/enrichment/${id}/export?format=csv`, "/lists/uk/enrichment"]) assert.equal((await fetch(`${base}/api${path}`)).status, 401, path);
  assert.equal(asked, calls);
  // The same address written differently must not get around the pilot, and nothing is accepted from another site.
  for (const path of ["/inbox/reply", "/inbox/r%65ply", "/%72uns", "/integrations/%61pollo-lists", "/%69nbox/repl%79"]) assert.ok([400, 403].includes((await call(page, path, {})).status), `${path} is refused`);
  const cookies = (await page.context().cookies()).map(c => `${c.name}=${c.value}`).join("; ");
  const send = headers => fetch(`${base}/api/lists`, { method: "POST", headers: { "Content-Type": "application/json", cookie: cookies, ...headers }, body: "{}" }).then(r => r.status);
  assert.equal(await send({ "sec-fetch-site": "cross-site" }), 403); assert.equal(await send({ "sec-fetch-site": "same-site" }), 403); assert.notEqual(await send({ "sec-fetch-site": "same-origin" }), 403);
  // A saved mailbox password is never sent to a server entered later without it.
  db.prepare("INSERT INTO email_accounts (id, name, from_email, smtp_host, username, password) VALUES ('box', 'Demo', 'demo@example.invalid', 'smtp.example.invalid', 'demo', 'stored')").run();
  const put = body => page.evaluate(async ([url, body]) => (await fetch(url, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })).status, [`${base}/api/email-accounts/box`, body]);
  assert.equal(await put({ imap_host: "imap.other.invalid" }), 400); assert.equal(await put({ smtp_host: "smtp.other.invalid" }), 400);
  assert.equal(await put({ name: "Renamed", smtp_host: "smtp.example.invalid" }), 200); assert.equal(await put({ imap_host: "imap.other.invalid", password: "again" }), 200);
  // An approved contact who was looked up stays that person.
  assert.equal(await page.evaluate(async url => (await fetch(url, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ first_name: "Someone", last_name: "Else", full_name: "Someone Else" }) })).status, `${base}/api/targets/${ids[1]}`), 200);
  assert.equal((await call(page, "/lists/uk/enrichment", { action: "preview", contacts: [contacts[1]] })).body.contacts[0].problem, "not_approved"); assert.equal(asked, calls);
  // Ten wrong passwords close that name for a while, not everybody else's.
  const login = async (user, secret) => { const { csrfToken } = await fetch(`${base}/api/auth/csrf`).then(async r => ({ ...(await r.json()), jar: r.headers.getSetCookie() })).then(d => { login.jar = d.jar.map(c => c.split(";")[0]).join("; "); return d; });
    return (await fetch(`${base}/api/auth/callback/credentials`, { method: "POST", redirect: "manual", headers: { "Content-Type": "application/x-www-form-urlencoded", cookie: login.jar }, body: new URLSearchParams({ csrfToken, email: user, password: secret, json: "true" }) })).status; };
  for (let i = 0; i < 12; i++) assert.equal(await login("stranger@example.invalid", "wrong"), 401);
  for (let i = 0; i < 12; i++) assert.equal(await login(email, password), 200, "signing in correctly never counts against anyone");
  for (let i = 0; i < 10; i++) await login(secondEmail, "wrong");
  assert.equal(await login(secondEmail, password), 401, "too many wrong passwords");
  console.log("ok pilot limits, other sites, mailbox passwords and sign-in limits");

  // The same limits without the pilot screens, after the server was killed in the middle of a lookup.
  const stop = async signal => { const gone = new Promise(resolve => app.once("exit", resolve)); app.kill(signal); await gone; };
  await stop("SIGTERM"); const cookieJar = (await page.context().cookies()).filter(c => c.name.includes("session"));
  await boot({ LINKI_PILOT: "" }); await page.context().addCookies(cookieJar); await page.goto(base + "/setup");
  await page.getByText("3 contacts are approved for a lookup.").waitFor(); assert.equal(await page.getByText(/pilot/i).filter({ visible: true }).count(), 0, "the full screens");
  // A list from a file needs no LinkedIn account; one that came from LinkedIn without saying whose is still listed.
  const unlinked = page.getByText("1 list without", { exact: false }).or(page.getByText("A list without a LinkedIn account")).first(); assert.equal(await unlinked.isVisible(), false);
  db.prepare("INSERT INTO lists (id, name, sales_nav_url) VALUES ('older', 'Older list', 'https://www.linkedin.com/sales/lists/people/7000000000000000001')").run(); await page.reload(); await unlinked.waitFor();
  db.prepare("DELETE FROM lists WHERE id = 'older'").run();
  db.prepare("INSERT INTO integrations (key, api_key) VALUES ('apollo', 'saved') ON CONFLICT(key) DO UPDATE SET api_key = 'saved'").run();
  for (const [path, body] of [["/lists/uk/apollo-enrich", {}], ["/lists/uk/import-apollo", { apollo_list_id: "x" }], ["/runs", {}], ["/runs/x/start", {}], ["/inbox/reply", {}], ["/email-accounts/box/test", {}], [`/targets/${ids[0]}/emails`, {}], ["/accounts/x/login", {}]]) assert.equal((await call(page, path, body)).status, 403, path);
  assert.equal((await call(page, "/integrations/apollo-lists")).status, 403);
  const fourth = { id: ids[3], domain: "acme.co.uk" }, jobs = () => db.prepare("SELECT count(*) n FROM enrichment_jobs").get().n, had = jobs();
  assert.equal((await call(page, "/lists/uk/enrichment", { action: "preview", contacts: [fourth] })).body.contacts[0].problem, "not_approved");
  assert.equal((await call(page, "/lists/uk/enrichment", { action: "start", request_key: "44444444-4444-4444-8444-444444444444", contacts: [fourth] })).status, 409); assert.equal(jobs(), had); assert.equal(asked, calls);
  const finderNow = async () => (await call(page, "/setup")).body.finder;
  assert.deepEqual((({ database, service, approved, last }) => [database, service, approved, last.checked])(await finderNow()), [true, "up", 3, 3]);
  finderStatus = 503; let now = await finderNow(); assert.deepEqual([now.database, now.service], [true, "down"], "the service is down, the database is not"); await page.reload(); await page.getByText("The email finder does not answer.").waitFor(); finderStatus = 200;
  await sockets.stop(); now = await finderNow(); assert.deepEqual([now.database, now.service], [false, "up"], "the database is down, the service is not"); await page.reload(); await page.getByText("The results database does not answer.").waitFor();
  sockets = new PGLiteSocketServer({ db: pg, host: "127.0.0.1", port: pgPort, maxConnections: 5 }); await sockets.start(); for (let i = 0; i < 20 && !(await finderNow()).database; i++) await wait(250); assert.equal((await finderNow()).database, true, "it comes back by itself");
  await page.goto(base + "/inbox"); await page.getByText("Sending is turned off on this server, so no email replies arrive.").waitFor(); await page.getByText("LinkedIn messages are not read or sent here.", { exact: false }).waitFor();
  console.log("ok the limits hold without the pilot screens, and each part of the finder reports for itself");
  db.prepare("UPDATE targets SET first_name = NULL, last_name = NULL, full_name = 'Zoë O''Neil' WHERE id = ?").run(ids[1]); holding = true;
  const before = (await pg.query("SELECT count(*)::int n FROM ne.enrichment_results")).rows[0].n, again = { action: "start", request_key: "55555555-5555-4555-8555-555555555555", contacts: [{ id: ids[1], domain: "acme.co.uk" }] };
  const held = (await call(page, "/lists/uk/enrichment", again)).body.job.id; for (let i = 0; i < 80 && asked === calls; i++) await wait(100); assert.equal(asked, calls + 1, "the lookup had begun"); await stop("SIGKILL"); holding = false;
  await pg.query("UPDATE ne.job_items SET lease_until = clock_timestamp() WHERE lease_until IS NOT NULL"); // the three-minute lease of the killed worker, without the wait
  await boot({ LINKI_PILOT: "" }); assert.equal((await call(page, "/lists/uk/enrichment", again)).body.job.id, held, "the repeated request finds the same job");
  let job; for (let i = 0; i < 80; i++) { job = (await call(page, `/enrichment/${held}`)).body.job; if (job.status === "done") break; await wait(300); }
  assert.equal(job.status, "done"); assert.equal(jobs(), had + 1, "one job"); assert.equal((await pg.query("SELECT count(*)::int n FROM ne.enrichment_results")).rows[0].n, before + 1, "one result"); assert.equal(asked, calls + 2, "the interrupted lookup and its one repeat");
  console.log("ok a server killed during a lookup finishes the same job once");
  assert.doesNotMatch(log, /byrne|oneil|acme|Bearer/i, "no names, addresses or keys in the log");
  console.log("PASS enrichment in the application: preview, three outcomes, reload, PostgreSQL, CSV, XLSX, approved contacts only, second operator, anonymous, clean log");
} catch (error) {
  console.error(log.replaceAll(password, "[redacted]").replaceAll(secret, "[redacted]").replaceAll(token, "[redacted]"));
  throw error;
} finally {
  await browser?.close();
  if (app && app.exitCode === null && app.signalCode === null) {
    const exit = new Promise(resolve => app.once("exit", resolve)); app.kill("SIGTERM");
    await Promise.race([exit, wait(3000)]);
    if (app.exitCode === null && app.signalCode === null) app.kill("SIGKILL");
  }
  for (const server of [finder, sites]) { server?.close(); server?.closeAllConnections?.(); } await sockets?.stop(); await pg.close();
  await rm(tmp, { recursive: true, force: true });
}
