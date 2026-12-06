import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import Database from "better-sqlite3";
import bcrypt from "bcryptjs";
import { request } from "playwright";
import { encode } from "next-auth/jwt";

const dir = await mkdtemp(join(tmpdir(), "linki-data-only-"));
const dbPath = join(dir, "fixture.db");
const base = "http://127.0.0.1:48732";
const prefix = process.env.LINKI_TEST_BASE_PATH ?? "";
assert.ok(prefix === "" || prefix === "/leadops/linki");
const p = (path) => prefix + path;
const testTokenName = prefix ? "linki-auth.session-token" : "next-auth.session-token";
const ownerId = randomUUID(), otherId = randomUUID();
const ownerEmail = "owner@example.invalid", otherEmail = "other@example.invalid";
const password = randomBytes(24).toString("hex");
const secret = randomBytes(32).toString("hex");
const serviceSecret = randomBytes(32).toString("hex");
const clients = [];
let server;
let serverLog = "";
try {
  const db = new Database(dbPath);
  try {
    db.exec("CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL, created_at TEXT DEFAULT (datetime('now')))");
    const hash = await bcrypt.hash(password, 10);
    const insert = db.prepare("INSERT INTO users (id, email, password_hash) VALUES (?, ?, ?)");
    insert.run(ownerId, ownerEmail, hash);
    insert.run(otherId, otherEmail, hash);
  } finally { db.close(); }

  server = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "--hostname", "127.0.0.1", "--port", "48732"], {
    env: {
      PATH: process.env.PATH, HOME: process.env.HOME, LANG: "C.UTF-8",
      NODE_ENV: "production", NEXT_TELEMETRY_DISABLED: "1",
      LINKI_DB_PATH: dbPath, NEXTAUTH_URL: prefix ? base + p("/api/auth") : base, LINKI_BASE_PATH: prefix, NEXTAUTH_SECRET: secret,
      INTERNAL_API_SECRET: serviceSecret, APP_VERSION: "dev", HEADLESS: "true",
      LINKI_DEPLOYMENT_PROFILE: "data-only", LINKI_EVALUATION_OWNER_ID: ownerId,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  for (const stream of [server.stdout, server.stderr]) stream.on("data", (chunk) => {
    serverLog = (serverLog + chunk.toString()).slice(-12000);
  });
  let ready = false;
  for (let i = 0; i < 60; i++) {
    if (server.exitCode !== null) throw new Error("Data-only test server exited early");
    try {
      if ((await fetch(base + p("/api/auth/csrf"), { signal: AbortSignal.timeout(1000) })).ok) { ready = true; break; }
    } catch {}
    await delay(500);
  }
  assert.equal(ready, true, "data-only server readiness");
  const client = async () => {
    const ctx = await request.newContext({ baseURL: base, timeout: 10000 });
    clients.push(ctx);
    return new Proxy(ctx, { get(target, key) {
      if (["get","post","put","patch","delete","head"].includes(key))
        return (path, options) => target[key](p(path), options);
      return Reflect.get(target, key, target);
    } });
  };
  const anonymous = await client(), owner = await client(), other = await client();
  const login = async (ctx, email) => {
    const csrf = await ctx.get("/api/auth/csrf");
    assert.equal(csrf.status(), 200);
    const { csrfToken } = await csrf.json();
    return ctx.post("/api/auth/callback/credentials", {
      form: { csrfToken, email, password, callbackUrl: base + p("/"), json: "true" },
    });
  };
  assert.equal((await anonymous.get("/api/lists")).status(), 401, "anonymous denied");
  assert.equal((await anonymous.get("/api/lists", { headers: { "x-internal-secret": serviceSecret } })).status(), 401, "service credential not sufficient");
  assert.equal((await anonymous.post("/api/auth/signup", { data: {} })).status(), 403, "signup disabled");
  await login(other, otherEmail);
  assert.equal((await other.get("/api/lists")).status(), 401, "non-owner login denied");
  const otherSession = await encode({ secret, token: { sub: otherId, email: ownerEmail } });
  assert.equal((await anonymous.get("/api/lists", { headers: { cookie: testTokenName + "=" + otherSession } })).status(), 401, "different subject denied");
  const loginResult = await login(owner, ownerEmail);
  if (prefix) {
    assert.equal((await loginResult.json()).url, base + p("/"), "credentials callback is prefixed");
    const cookie = loginResult.headersArray().find(({name,value}) => name.toLowerCase() === "set-cookie" && value.startsWith(testTokenName + "="));
    assert.ok(cookie, "distinct session cookie exists");
    assert.ok(cookie.value.includes("Path=" + prefix) && cookie.value.includes("HttpOnly") &&
      cookie.value.includes("SameSite=Lax") && !cookie.value.includes("Domain="), "host-only path-scoped auth cookie");
    const unprefixed = await fetch(base + "/api/lists", { headers:{cookie:cookie.value.split(";")[0]},redirect:"manual" });
    assert.equal(unprefixed.status,404,"no root-level API alias");
    const asset = await anonymous.get("/logo_linki.png");
    assert.equal(asset.status(),200,"prefixed logo served");
    assert.match(asset.headers()["content-type"], /^image\/png/);
    const loginHtml = await anonymous.get("/login");
    assert.ok((await loginHtml.text()).includes(prefix + "/_next/static/"), "prefixed compiled static assets");
  }
  const session = await owner.get("/api/auth/session");
  assert.equal((await session.json()).user.email, ownerEmail, "real owner credentials session");
  assert.equal((await owner.get("/api/lists")).status(), 200, "owner read");
  assert.equal((await owner.post("/api/accounts/00000000-0000-4000-8000-000000000001/login",{data:{step:"await"}})).status(),403,"account login denied in private evaluation");
  for (const route of ["/api/accounts", "/api/workflows", "/api/email-accounts", "/api/mcp"]) {
    assert.equal((await owner.get(route)).status(), 403, "external/automation surface denied: " + route);
  }
  const created = await owner.post("/api/lists", { data: { name: "Synthetic list" } });
  assert.equal(created.status(), 201);
  const { id } = await created.json();
  const csv = "first_name,last_name,email\nFixture,Alpha,alpha@example.invalid\nFixture,Beta,beta@example.invalid\n";
  const imported = await owner.post("/api/lists/" + id + "/import-csv", { data: { csv } });
  assert.equal(imported.status(), 200);
  assert.equal((await imported.json()).imported, 2);
  const repeated = await owner.post("/api/lists/" + id + "/import-csv", { data: { csv } });
  assert.equal(repeated.status(), 200);
  assert.equal((await repeated.json()).skipped, 2);
  const saved = await owner.get("/api/lists/" + id);
  assert.equal(saved.status(), 200);
  assert.equal((await saved.json()).targets.length, 2);
  const page = await anonymous.get("/lists/" + id, { maxRedirects: 0 });
  assert.ok([301,302,303,307,308,401,403].includes(page.status()), "anonymous SSR page must be denied");
  if (prefix) assert.equal(new URL(page.headers().location, base).href, base + p("/login"), "anonymous redirect stays in app");
  assert.ok(!(await page.text()).includes("alpha@example.invalid"), "anonymous HTML must not disclose contact data");
  const nonOwnerPage = await anonymous.get("/lists/" + id, { maxRedirects: 0, headers: { cookie: testTokenName + "=" + otherSession } });
  assert.ok([301,302,303,307,308,401,403].includes(nonOwnerPage.status()), "non-owner SSR page must be denied");
  const buildId = (await readFile(join(process.cwd(), ".next", "BUILD_ID"), "utf8")).trim();
  const dataResponse = await anonymous.get("/_next/data/" + buildId + "/lists/" + id + ".json", { maxRedirects: 0 });
  const dataBody = await dataResponse.text();
  assert.ok(!dataBody.includes("alpha@example.invalid") && !dataBody.includes("Synthetic list"), "anonymous Next data must not disclose records");
  const ownerPage = await owner.get("/lists/" + id, { maxRedirects: 0 });
  assert.equal(ownerPage.status(), 200, "owner SSR remains available");
  assert.ok((await ownerPage.text()).includes("Synthetic list"));
  for (const data of [{name: {}},{name:"   "},{name:"valid",description:[]},{}]) {
    const invalid=await owner.post("/api/lists",{data});
    assert.equal(invalid.status(),400,"invalid list payload");
  }
  const malformed=await owner.post("/api/lists/"+id+"/import-csv",{data:{csv:123}});
  assert.equal(malformed.status(),400);
  const oversized=await owner.post("/api/lists/"+id+"/import-csv",{data:{csv:"a".repeat(2*1024*1024+1)}});
  assert.equal(oversized.status(),413);
  const exportRoute="/api/lists/"+id+"/export-csv";
  assert.equal((await other.get(exportRoute)).status(),401);
  const exported=await owner.get(exportRoute);
  assert.equal(exported.status(),200);
  assert.ok(exported.headers()["content-type"].startsWith("text/csv"));
  const csvBody=await exported.text();
  assert.ok(csvBody.includes("alpha@example.invalid")&&csvBody.includes("beta@example.invalid"));
  assert.ok(!csvBody.includes("password_hash")&&!csvBody.includes("cookies_json"));
  console.log("PASS: private SSR and Next data denied, owner page, malformed/oversized request rejection and authorized CSV export");
  assert.equal((await owner.get("/api/lists/" + id + "/csv-template")).status(), 200);
  assert.equal((await other.get("/api/lists/" + id)).status(), 401, "non-owner resource read denied");
  assert.equal((await owner.delete("/api/lists/" + id)).status(), 403, "unapproved destructive method denied");
  assert.equal((await owner.post("/api/lists/" + id + "/import", { data: {} })).status(), 403, "external import denied");
  for (const route of ["/api/lists/"+id+"/enrich","/api/lists/"+id+"/apollo-enrich","/api/integrations/apollo-lists","/api/runs"]) assert.equal((await owner.post(route,{data:{}})).status(),403,"outbound integration denied before execution");
  const state = await owner.get("/api/system/update");
  assert.equal(state.status(), 200);
  assert.equal((await state.json()).checkedAt, null, "update poll not scheduled");
  assert.ok(!serverLog.includes("[runner] Global loop started"), "background runner not started");
  const csrf = await owner.get("/api/auth/csrf");
  const { csrfToken } = await csrf.json();
  const logout = await owner.post("/api/auth/signout", { form: {
    csrfToken, callbackUrl: prefix ? base + "/unrelated-public-page" : base + p("/login"), json: "true",
  } });
  assert.ok(logout.ok());
  if (prefix) assert.equal((await logout.json()).url, base + p("/"), "callback cannot escape to sibling path");
  assert.equal((await owner.get("/api/lists")).status(), 401, "logout clears owner session");
  console.log("PASS: native data-only API, real owner sign-in and logout, non-owner denial, blocked automation, two-row CSV import and replay, update poll and runner not started");
} catch (error) {
  console.error(serverLog.replaceAll(password, "[redacted]").replaceAll(secret, "[redacted]").replaceAll(serviceSecret, "[redacted]"));
  throw error;
} finally {
  for (const ctx of clients) await ctx.dispose();
  if (server && server.exitCode === null && server.signalCode === null) {
    const exited = new Promise((resolve) => server.once("exit", resolve));
    server.kill("SIGTERM");
    await Promise.race([exited, delay(3000)]);
    if (server.exitCode === null && server.signalCode === null) server.kill("SIGKILL");
  }
  await rm(dir, { recursive: true, force: true });
}
