import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import Database from "better-sqlite3";
import { chromium } from "playwright";
import { encode } from "next-auth/jwt";
import { encryptSecret } from "../lib/crypto.ts";

const dir = await mkdtemp(join(tmpdir(), "linki-smoke-"));
const dbPath = join(dir, "fixture.db");
const base = "http://127.0.0.1:48731";
const password = randomBytes(24).toString("hex");
const inviteCode = randomBytes(24).toString("hex");
const sessionSecret = randomBytes(32).toString("hex");
const serviceSecret = randomBytes(32).toString("hex");
const email = "operator@example.invalid";
const providerFixture = randomBytes(32).toString("hex");
const version = (await readFile("VERSION", "utf8")).trim();
const revision = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
let server;
let serverLog = "";
function startServer() {
  const child = spawn(process.execPath, [
  "node_modules/next/dist/bin/next", "start", "--hostname", "127.0.0.1", "--port", "48731",
], {
  env: {
    PATH: process.env.PATH, HOME: process.env.HOME, LANG: "C.UTF-8",
    NODE_ENV: "production", NEXT_TELEMETRY_DISABLED: "1",
    LINKI_DB_PATH: dbPath, NEXTAUTH_URL: base,
    NEXTAUTH_SECRET: sessionSecret,
    INTERNAL_API_SECRET: serviceSecret,
    AUTH_PASSWORD: inviteCode, APP_VERSION: version, APP_REVISION: revision, HEADLESS: "true",
  },
  stdio: ["ignore", "pipe", "pipe"],
});
  for (const stream of [child.stdout, child.stderr]) {
    stream.on("data", (chunk) => { serverLog = (serverLog + chunk.toString()).slice(-6000); });
  }
  return child;
}
async function stopServer() {
  if (!server || server.exitCode !== null || server.signalCode !== null) return;
  const exited = new Promise((resolve) => server.once("exit", resolve));
  server.kill("SIGTERM");
  await Promise.race([exited, delay(3000)]);
  if (server.exitCode === null && server.signalCode === null) {
    server.kill("SIGKILL");
    await exited;
  }
}
async function waitReady() {
  let ready = false;
  for (let i = 0; i < 60; i++) {
    if (server.exitCode !== null) throw new Error("Local test server exited early");
    try {
      if ((await fetch(base + "/api/auth/csrf", { signal: AbortSignal.timeout(1000) })).ok) { ready = true; break; }
    } catch {}
    await delay(500);
  }
  assert.equal(ready, true, "test server readiness");
}
let browser;
try {
  server = startServer();
  await waitReady();
  for (const route of ["/api/targets", "/api/lists", "/api/workflows", "/api/email-health"]) {
    assert.equal((await fetch(base + route)).status, 401, "anonymous denial: " + route);
  }
  assert.equal((await fetch(base + "/api/targets", { headers: { cookie: "next-auth.session-token=invalid.fixture" } })).status, 401, "malformed session denied");
  assert.equal((await fetch(base + "/api/lists", {headers:{"x-internal-secret":serviceSecret}})).status,401,"internal service disabled by default");
  assert.equal((await fetch(base + "/api/mcp")).status,404,"commercial MCP route absent in public build");
  const expired = await encode({ secret: sessionSecret, token: { sub: "expired-fixture", email }, maxAge: -60 });
  assert.equal((await fetch(base + "/api/targets", { headers: { cookie: "next-auth.session-token=" + expired } })).status, 401, "expired session denied");
  console.log("PASS: anonymous, malformed and expired session denial");
  const signup = await fetch(base + "/api/auth/signup", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password, inviteCode }),
  });
  assert.equal(signup.status, 201, "synthetic account signup");

  const db = new Database(dbPath);
  try {
    db.transaction(() => {
      db.prepare("INSERT INTO lists (id, name, purpose) VALUES (?, ?, ?)").run("fixture-list", "Fixture list", "email");
      const add = db.prepare("INSERT INTO targets (id, full_name, company) VALUES (?, ?, ?)");
      const member = db.prepare("INSERT INTO list_targets (list_id, target_id) VALUES (?, ?)");
      for (const [id, name] of [["fixture-alpha", "Fixture Alpha"], ["fixture-beta", "Fixture Beta"]]) {
        add.run(id, name, "Synthetic company");
        member.run("fixture-list", id);
      }
      const encrypted = encryptSecret(providerFixture, sessionSecret);
      db.prepare("INSERT INTO accounts (id,name,email,cookies_json) VALUES (?,?,?,?)").run("secret-fixture","Synthetic account","provider@example.invalid",encrypted);
      db.prepare("INSERT INTO email_accounts (id,name,from_email,smtp_host,username,password,imap_password) VALUES (?,?,?,?,?,?,?)").run("secret-mail","Synthetic mail","mail@example.invalid","example.invalid","fixture",encrypted,encrypted);
      db.prepare("INSERT INTO integrations (key,api_key) VALUES (?,?)").run("fixture-secret",encrypted);
      db.prepare("INSERT INTO workflows (id, name) VALUES (?, ?)").run("fixture-workflow", "Fixture workflow");
      db.prepare("INSERT INTO workflow_steps (id, workflow_id, step_order, step_type, delay_seconds) VALUES (?, ?, ?, ?, ?)").run("fixture-step", "fixture-workflow", 1, "delay", 60);
    })();
  } finally { db.close(); }

  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ serviceWorkers: "block" });
  await context.route("**/*", (route) => new URL(route.request().url()).origin === base ? route.continue() : route.abort());
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));

  await page.goto(base + "/login");
  await page.getByPlaceholder("you@example.com").fill(email);
  await page.getByPlaceholder("Your password").fill("invalid-fixture-password");
  await page.locator('button[type="submit"]').click();
  await page.getByText("Incorrect email or password.", { exact: true }).waitFor();
  await page.getByPlaceholder("Your password").fill(password);
  await page.locator('button[type="submit"]').click();
  await page.waitForURL((url) => url.pathname === "/");
  assert.equal((await context.request.get(base + "/api/targets")).status(), 200, "authenticated contact API");
  console.log("PASS: anonymous denial and native browser sign-in");
  const release = await context.request.get(base + "/api/system/update");
  assert.equal(release.status(), 200);
  const identity = await release.json();
  assert.equal(identity.current, version);
  assert.equal(identity.revision, revision);
  await page.getByText("v" + version, { exact: true }).waitFor();
  console.log("PASS: exact native build revision and visible product version");
  for (const route of ["/api/accounts","/api/email-accounts","/api/email-accounts/secret-mail","/api/integrations"]) {
    const response=await context.request.get(base+route);
    assert.equal(response.status(),200);
    const body=await response.text();
    assert.ok(!body.includes(providerFixture),"complete provider secret not returned");
    assert.ok(!body.includes("v1:"),"encrypted provider value not returned");
  }
  console.log("PASS: synthetic provider credential non-disclosure through native API");
  const loginRoute = base + "/api/accounts/secret-fixture/login";
  const authRoute = base + "/api/accounts/secret-fixture/authenticate";
  const officialRoute = base + "/api/linkedin/connect";
  for (const route of [loginRoute, authRoute, officialRoute]) {
    assert.equal((await fetch(route,{method:"POST",headers:{"content-type":"application/json"},body:"{}"})).status,401,"anonymous denied");
  }
  for (const route of [loginRoute, authRoute]) {
    for (const data of [{},{step:"invalid"},{step:"verify",code:[]},{step:"await",password:"fixture"},{step:"start",email:"other@example.invalid",password:"fixture"}]) {
      const response = await context.request.post(route,{data});
      assert.equal(response.status(),410,"retired account login denied before external activity");
    }
  }
  const status = await context.request.get(officialRoute);
  assert.equal(status.status(),200);
  assert.deepEqual(await status.json(),{configured:false,receipts:[]});
  assert.equal((await context.request.post(officialRoute,{data:{accountId:"secret-fixture"},headers:{origin:base}})).status(),503,"unconfigured official sign-in fails closed");
  for (const route of ["/api/accounts/secret-fixture/li-stats", "/api/accounts/secret-fixture/sync-accepted", "/api/lists/fixture/import", "/api/lists/fixture/enrich", "/api/lists/fixture/sync-status", "/api/targets/fixture/profile-scrape", "/api/runs", "/api/runs/fixture/start", "/api/runs/fixture/retry", "/api/runs/fixture/enroll"]) {
    const response = await context.request.post(base + route, {data:{}});
    assert.equal(response.status(), 403, route + " denied");
    assert.match((await response.json()).error, /approved official API/);
  }
  assert.equal((await context.request.get(base + "/api/runs")).status(),200);
  assert.equal((await context.request.get(base + "/api/lists")).status(),200);
  console.log("PASS: legacy LinkedIn operations denied before job creation; local reads preserved");
  console.log("PASS: account login routes retired; anonymous and unconfigured official sign-in denied; no external account contacted");

  await page.goto(base + "/contacts");
  await page.getByRole("heading", { name: "Contacts", exact: true }).waitFor();
  await page.getByText("Fixture Alpha", { exact: true }).waitFor();
  await page.getByText("Fixture Beta", { exact: true }).waitFor();
  const search = page.getByPlaceholder("Search name, company…");
  await search.fill("Fixture Beta");
  await page.getByText("Fixture Alpha", { exact: true }).waitFor({ state: "hidden" });
  await page.getByText("Fixture Beta", { exact: true }).waitFor();
  await search.fill("");
  await page.getByText("Fixture Alpha", { exact: true }).waitFor();
  console.log("PASS: real contact retrieval and debounced search");

  // A real local import must agree across list detail, dashboard and export.
  // Synthetic addresses only; no provider requests or customer records.
  const before = await (await context.request.get(base + "/api/dashboard/stats")).json();
  const created = await context.request.post(base + "/api/lists", {data:{name:"Import reconciliation fixture"}});
  assert.equal(created.status(),201);
  const importedList = (await created.json()).id;
  const csv = "email,first_name,last_name\nfixture-import-a@example.invalid,Import,Alpha\nfixture-import-b@example.invalid,Import,Beta\nfixture-import-c@example.invalid,Import,Gamma";
  const importUrl = base + "/api/lists/" + importedList + "/import-csv";
  const imported = await context.request.post(importUrl,{data:{csv}});
  assert.equal(imported.status(),200);
  assert.deepEqual(await imported.json(),{imported:3,updated:0,skipped:0,errors:[]});
  const replay = await context.request.post(importUrl,{data:{csv}});
  assert.equal(replay.status(),200);
  assert.deepEqual(await replay.json(),{imported:0,updated:0,skipped:3,errors:[]});
  const detail = await (await context.request.get(base + "/api/lists/" + importedList)).json();
  assert.equal(detail.targets.length,3);
  const allLists = await (await context.request.get(base + "/api/lists")).json();
  assert.equal(allLists.find(l=>l.id===importedList).target_count,3);
  const scoped = await (await context.request.get(base + "/api/dashboard/stats?list_id=" + importedList)).json();
  assert.equal(scoped.totals.total_targets,3);
  const global = await (await context.request.get(base + "/api/dashboard/stats")).json();
  assert.equal(global.totals.total_targets,before.totals.total_targets+3);
  const exported = await context.request.get(base + "/api/lists/" + importedList + "/export-csv");
  assert.equal(exported.status(),200);
  const exportedText = await exported.text();
  for (const suffix of ["a","b","c"]) assert.ok(exportedText.includes("fixture-import-"+suffix+"@example.invalid"));
  await page.goto(base + "/lists/" + importedList);
  await page.getByRole("heading",{name:"Import reconciliation fixture"}).waitFor();
  await page.getByRole("button",{name:"Import",exact:true}).click();
  assert.equal(await page.getByRole("button",{name:/Sales Navigator search/}).isEnabled(),false);
  assert.equal(await page.getByRole("button",{name:/CSV file/}).isEnabled(),true);
  console.log("PASS: local CSV import/replay, membership, dashboard, export and disabled unauthorized source");

  // Contact filter option counts must refresh after a membership-changing write.
  await page.goto(base + "/contacts");
  await page.getByRole("heading", { name: "Contacts", exact: true }).waitFor();
  await page.getByRole("combobox").first().selectOption({ label: "Import reconciliation fixture (3)" });
  const fixtureRow = page.getByRole("row").filter({ hasText: "fixture-import-a@example.invalid" });
  await fixtureRow.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await page.getByRole("button", { name: "Delete permanently", exact: true }).click();
  await page.getByRole("option", {name: "Import reconciliation fixture (2)", exact: true}).waitFor({state:"attached"});
  await fixtureRow.waitFor({state:"detached"});
  const afterDelete = await (await context.request.get(base + "/api/dashboard/stats?list_id=" + importedList)).json();
  assert.equal(afterDelete.totals.total_targets,2);
  console.log("PASS: contact deletion refreshes list selector and dashboard counts");


  await page.goto(base + "/dialer/settings");
  await page.getByRole("heading", { name: "Dialer settings" }).waitFor();
  const miso = page.getByRole("button", { name: /Miso/ });
  await miso.click();
  await page.reload();
  await page.getByRole("heading", { name: "Dialer settings" }).waitFor();
  await page.getByRole("button", { name: /Miso/ }).and(page.locator('[class*="border-primary/40"]')).waitFor();
  console.log("PASS: browser preference persists across reload");

  for (const [route, heading] of [
    ["/dialer", "Dialer"], ["/dialer/analytics", "Dialer analytics"],
    ["/email-health", "Email Health"], ["/settings", "Settings"], ["/inbox", "Inbox"],
  ]) {
    await page.goto(base + route);
    await page.getByRole("heading", { name: heading, exact: true }).waitFor();
    console.log("PASS: " + route + " native page renders");
  }

  await page.goto(base + "/workflows/fixture-workflow");
  await page.getByRole("heading", { name: "Fixture workflow", exact: true }).waitFor();
  await page.getByRole("button", { name: "analytics", exact: true }).click();
  await page.getByText("Funnel", { exact: true }).waitFor();
  console.log("PASS: idle workflow analytics renders");
  const csrf = await context.request.get(base + "/api/auth/csrf");
  assert.equal(csrf.status(), 200);
  const { csrfToken } = await csrf.json();
  const signout = await context.request.post(base + "/api/auth/signout", {
    form: { csrfToken, callbackUrl: base + "/login", json: "true" },
  });
  assert.ok(signout.ok(), "signout request");
  assert.equal((await context.request.get(base + "/api/targets")).status(), 401, "session cookie cleared after logout");
  console.log("PASS: invalid credentials rejected and logout clears browser session");
  await stopServer();
  server = startServer();
  await waitReady();
  await page.goto(base + "/login");
  await page.getByPlaceholder("you@example.com").fill(email);
  await page.getByPlaceholder("Your password").fill(password);
  await page.locator('button[type="submit"]').click();
  await page.waitForURL((url) => url.pathname === "/");
  await page.goto(base + "/contacts");
  await page.getByText("Fixture Alpha", { exact: true }).waitFor();
  await page.getByText("Fixture Beta", { exact: true }).waitFor();
  const restartedIdentity = await (await context.request.get(base + "/api/system/update")).json();
  assert.equal(restartedIdentity.current, version);
  assert.equal(restartedIdentity.revision, revision);
  console.log("PASS: persistent synthetic contacts, account and revision after full process restart");
  assert.deepEqual(errors, [], "no browser runtime exceptions");
  console.log("PASS: isolated application smoke; no LinkedIn account or outreach actions");
} catch (error) {
  console.error(serverLog.replaceAll(password, "[redacted]").replaceAll(inviteCode, "[redacted]").replaceAll(sessionSecret, "[redacted]").replaceAll(serviceSecret,"[redacted]").replaceAll(providerFixture,"[redacted]"));
  throw error;
} finally {
  if (browser) await browser.close();
  await stopServer();
  await rm(dir, { recursive: true, force: true });
}
