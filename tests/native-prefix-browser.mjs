import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import Database from "better-sqlite3";
import bcrypt from "bcryptjs";
import { chromium } from "playwright";

const tmp = await mkdtemp(join(tmpdir(), "linki-native-prefix-"));
const dbPath = join(tmp, "browser.db");
const origin = "http://127.0.0.1:3967", prefix = "/leadops/linki", base = origin + prefix;
const email = "operator@example.invalid", owner = randomUUID();
const password = randomBytes(24).toString("hex"), secret = randomBytes(32).toString("hex");
let app, browser, log = "";
try {
  const db = new Database(dbPath);
  try {
    db.exec("CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL, created_at TEXT DEFAULT (datetime('now')))");
    db.prepare("INSERT INTO users(id,email,password_hash) VALUES(?,?,?)").run(owner,email,bcrypt.hashSync(password,10));
  } finally { db.close(); }
  app = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "--hostname", "127.0.0.1", "--port", "3967"], {
    env: {PATH:process.env.PATH,HOME:process.env.HOME,NODE_ENV:"production",
      LINKI_BASE_PATH:prefix,LINKI_DEPLOYMENT_PROFILE:"data-only",LINKI_ENABLE_INTERNAL_API:"false",
      LINKI_EVALUATION_OWNER_ID:owner,LINKI_DB_PATH:dbPath,NEXTAUTH_URL:base+"/api/auth",
      NEXTAUTH_SECRET:secret,NEXT_TELEMETRY_DISABLED:"1",APP_VERSION:"dev"},
    stdio:["ignore","pipe","pipe"],
  });
  for (const stream of [app.stdout,app.stderr]) stream.on("data", data => { log = (log + data).slice(-3500); });
  let ready = false;
  for (let i=0; i<60 && app.exitCode===null; i++) {
    try { ready=(await fetch(base+"/api/auth/csrf",{signal:AbortSignal.timeout(800)})).ok; if(ready) break; } catch {}
    await wait(300);
  }
  assert.ok(ready, "built app reached auth endpoint");
  browser = await chromium.launch({headless:true, executablePath:process.env.LINKI_TEST_CHROMIUM});
  const ctx = await browser.newContext(), page = await ctx.newPage();
  await ctx.route("**/*", route => route.request().url().startsWith(origin+"/") ? route.continue() : route.abort());
  const rootRequests = [], wrongStatic = [];
  page.on("request", request => {
    const url = new URL(request.url());
    if (url.origin===origin && !url.pathname.startsWith(prefix+"/") && url.pathname!==prefix) rootRequests.push(url.pathname);
  });
  page.on("response", r => { if (r.url().includes("/_next/static/") && !r.ok()) wrongStatic.push(r.status()); });
  await page.goto(base+"/lists");
  assert.equal(page.url(), base+"/login");
  await page.getByPlaceholder("you@example.com",{exact:true}).fill(email);
  await page.getByPlaceholder("Your password",{exact:true}).fill(password);
  await Promise.all([page.waitForURL(u => u.origin===origin && [prefix,prefix+"/"].includes(u.pathname)),page.locator("button[type=submit]").click()]);
  await page.getByRole("link",{name:"Lists",exact:true}).first().click();
  await page.waitForURL(base+"/lists");
  await page.getByRole("heading",{name:"Lists",exact:true}).waitFor();
  await page.getByRole("button",{name:"New List",exact:true}).click();
  const list = "Private prefix acceptance "+randomBytes(4).toString("hex");
  await page.getByPlaceholder("e.g. Q1 SaaS Founders").fill(list);
  await page.getByRole("button",{name:"Create",exact:true}).click();
  // A new list opens with its import.
  await page.waitForURL(new RegExp(prefix + "/lists/[0-9a-f-]+$"));
  await page.getByRole("button",{name:/CSV file/}).waitFor();
  await page.goto(base+"/lists");
  await page.getByText(list,{exact:true}).click();
  await page.waitForURL(new RegExp(prefix + "/lists/[0-9a-f-]+$"));
  assert.ok(!(await ctx.cookies(origin+"/outside")).some(c=>c.name==="linki-auth.session-token"),"cookie omitted outside application");
  const cookie = (await ctx.cookies(base+"/lists")).find(c=>c.name==="linki-auth.session-token");
  assert.ok(cookie?.httpOnly && cookie.path===prefix && cookie.sameSite==="Lax");
  assert.deepEqual(rootRequests, [], "no app requests to root/sibling routes");
  assert.deepEqual(wrongStatic, [], "compiled prefixed static assets load");
  const anonymous = await browser.newContext();
  await anonymous.route("**/*", route => route.request().url().startsWith(origin+"/") ? route.continue() : route.abort());
  const deny = await anonymous.newPage();
  await deny.goto(page.url());
  assert.equal(deny.url(),base+"/login");
  assert.equal(await deny.getByText(list,{exact:true}).count(),0);
  assert.equal((await anonymous.request.get(base+"/api/lists")).status(),401);
  assert.equal((await ctx.request.post(base+"/api/lists/00000000-0000-4000-8000-000000000001/import",{data:{}})).status(),403);
  console.log("PASS: Chromium native prefixed login, navigation, compiled assets, create/reload/list details, scoped cookie, anonymous and external import denied");
} catch (error) {
  console.error(log.replaceAll(password,"[redacted]").replaceAll(secret,"[redacted]"));
  throw error;
} finally {
  if(browser) await browser.close();
  if(app && app.exitCode===null && app.signalCode===null) {
    const exit=new Promise(resolve=>app.once("exit",resolve)); app.kill("SIGTERM");
    await Promise.race([exit,wait(3000)]);
    if(app.exitCode===null && app.signalCode===null) app.kill("SIGKILL");
  }
  await rm(tmp,{recursive:true,force:true});
}
