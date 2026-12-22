import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("official sign-in checks gateway response before parsing and always resets loading", async () => {
  const s=await readFile(new URL("../pages/settings.tsx",import.meta.url),"utf8");
  const handler=s.slice(s.indexOf("async function submitLogin("),s.indexOf("async function refresh()",s.indexOf("async function submitLogin(")));
  assert.match(handler,/if \(!res\.ok\)[\s\S]*await res\.json\(\)/);
  assert.match(handler,/finally\s*\{[\s\S]*setAuthLoading\(false\)/);
  assert.match(handler,/target\.origin !== "https:\/\/www\.linkedin\.com"/);
  assert.doesNotMatch(handler,/loginForm|authForm|step: "start"|li_at/);
});
test("credential and session routes pass the operator gate before reading the body", async () => {
  for (const path of ["login","authenticate"]) {
    const src=await readFile(new URL(`../pages/api/accounts/[id]/${path}.ts`,import.meta.url),"utf8");
    const gate=src.indexOf("await accountOperatorRequest(req, res)");
    assert.ok(gate>0 && gate<src.indexOf("req.body"),path);
    assert.match(src,/if \(!operator\) return;/);
  }
  const gate=await readFile(new URL("../lib/linkedin/operator-request.ts",import.meta.url),"utf8");
  assert.match(gate,/linkedinBrowserAutomationAvailable\(\)/);
  assert.match(gate,/req\.headers\.authorization\) return deny\(401/);
  assert.match(gate,/SELECT id FROM users WHERE id = \?/);
});
test("restarted imports with a cancel request remain canceled",async()=>{
  const s=await readFile(new URL("../lib/import-jobs.ts",import.meta.url),"utf8");
  const fn=s.slice(s.indexOf("export function reconcileStaleImports"),s.indexOf("export async function processScheduledImports"));
  assert.match(fn,/WHEN cancel_requested = 1 THEN 'canceled'/);
  assert.doesNotMatch(fn,/cancel_requested = 0,/);
});

import { createLoginJobs } from "../lib/login-jobs.ts";
import { waitForLoginJob } from "../lib/login-client.ts";

const jobId = "a".repeat(36);
const tick = () => new Promise(resolve => setImmediate(resolve));
test("delayed authentication returns pending, rejects competing owners, and then succeeds", async () => {
  const jobs = createLoginJobs();
  let resolve, calls=0;
  const first = jobs.start("operator","account","start",()=>{calls++;return new Promise(r=>resolve=r)});
  assert.equal(first.state,"pending");
  assert.deepEqual(jobs.start("operator","account","start",async()=>{throw Error("duplicate")}),first);
  assert.equal(jobs.start("other","account","start",async()=>{}).state,"busy");
  assert.equal(jobs.get("other","account",first.id),null);
  assert.equal(jobs.get("operator","other",first.id),null);
  await tick();
  assert.equal(calls,1);
  resolve({status:"authenticated"});
  await tick();
  assert.deepEqual(jobs.get("operator","account",first.id),{id:first.id,state:"complete",result:{status:"authenticated"}});
});
test("challenge is operator-bound and continuation requires explicit action",async()=>{
  const jobs=createLoginJobs();
  assert.equal(jobs.start("a","acct","verify",async()=>{}).state,"no-challenge");
  const first=jobs.start("a","acct","start",async()=>({status:"challenge",kind:"otp",message:"Fixture"}));
  await tick();
  assert.equal(jobs.get("a","acct",first.id).result.kind,"otp");
  assert.equal(jobs.start("b","acct","verify",async()=>{}).state,"busy");
  const next=jobs.start("a","acct","verify",async()=>({status:"authenticated"}));
  await tick();
  assert.equal(jobs.get("a","acct",next.id).result.status,"authenticated");
});
test("failed jobs redact exception detail; completed jobs expire",async()=>{
  let now=0;
  const jobs=createLoginJobs(()=>now);
  const first=jobs.start("a","acct","start",async()=>{throw Error("secret fixture")});
  await tick();
  assert.deepEqual(jobs.get("a","acct",first.id),{id:first.id,state:"failed"});
  now=600_000;assert.equal(jobs.get("a","acct",first.id),null);
});
test("HTML 502, malformed JSON, 500 and invalid payload fail closed",async()=>{
  for (const [r,pattern] of [
    [new Response("<html>private fixture</html>",{status:502}),/502/],
    [Response.json({error:"private fixture"},{status:500}),/500/],
    [new Response("{",{headers:{"content-type":"application/json"}}),/Invalid login response/],
    [Response.json({id:jobId,state:"complete",result:{status:"wrong"}}),/Invalid login status/],
  ]) await assert.rejects(waitForLoginJob(async()=>r,async()=>{throw Error("unexpected poll")}),pattern);
});
test("client sends one POST then polls for authenticated or user-controlled challenge",async()=>{
  for (const result of [{status:"authenticated"},{status:"challenge",kind:"app",message:"Approve manually"},{status:"challenge",kind:"captcha",message:"Stop"}]) {
    let posts=0,polls=0;
    const got=await waitForLoginJob(
      async()=>{posts++;return Response.json({id:jobId,state:"pending"},{status:202})},
      async id=>{assert.equal(id,jobId);polls++;return Response.json({id,state:"complete",result})},
      async()=>{},
    );
    assert.deepEqual(got,result); assert.equal(posts,1);assert.equal(polls,1);
  }
});
test("timeout and poll failure never replay credential POST",async()=>{
  let posts=0,polls=0;
  await assert.rejects(waitForLoginJob(
    async()=>{posts++;return Response.json({id:jobId,state:"pending"},{status:202})},
    async()=>{polls++;return Response.json({id:jobId,state:"pending"})},async()=>{}
  ),/still running/);
  assert.equal(posts,1);assert.equal(polls,60);
});

test("login context acquisition is inside cleanup guard",async()=>{
  const s=await readFile(new URL("../lib/linkedin/session.ts",import.meta.url),"utf8");
  const fn=s.slice(s.indexOf("export async function startHeadlessLogin"),s.indexOf("export async function submitLoginChallenge"));
  assert.match(fn,/try\s*\{[\s\S]*ctx = await b\.newContext[\s\S]*page = await ctx\.newPage/);
  assert.match(fn,/finally\s*\{[\s\S]*ctx\?\.close/);
});

test("concurrent callers share one browser launch and failed launches release the slot", async () => {
  const s=await readFile(new URL("../lib/linkedin/session.ts",import.meta.url),"utf8");
  const { stripTypeScriptTypes }=await import("node:module");
  const src=s.slice(s.indexOf("async function getBrowser("),s.indexOf("const contextStarts"));
  const create=new Function("launchLinkedinBrowser", "requireLinkedInBrowserAutomation",stripTypeScriptTypes("let browser = null; let browserLaunch = null; const HEADLESS = true; "+src)+";return getBrowser;");
  let calls=0, resolve, reject;
  const get=create(()=>{calls++;return new Promise((r,j)=>{resolve=r;reject=j})},()=>{});
  const one=get(),two=get();
  assert.equal(calls,1);
  reject(Error("fixture failure"));
  await Promise.all([assert.rejects(one),assert.rejects(two)]);
  const third=get(), fourth=get();
  const fixture={isConnected:()=>true};
  assert.equal(calls,2);
  resolve(fixture);
  assert.equal(await third,fixture); assert.equal(await fourth,fixture);assert.equal(await get(),fixture);
});

test("boot reconciliation preserves canceled rows and resumable non-canceled rows", async()=>{
  const s=await readFile(new URL("../lib/import-jobs.ts",import.meta.url),"utf8");
  const {DatabaseSync}=await import("node:sqlite");
  const db=new DatabaseSync(":memory:");
  db.exec("CREATE TABLE list_imports(id TEXT, status TEXT, phase TEXT, page INTEGER, start_page INTEGER, cancel_requested INTEGER, scheduled_for TEXT, finished_at TEXT); INSERT INTO list_imports VALUES('cancel','running','test',3,4,1,NULL,NULL),('resume','running','test',3,4,0,NULL,NULL)");
  const src=s.slice(s.indexOf("export function reconcileStaleImports"),s.indexOf("export async function processScheduledImports"));
  const sql=src.match(/`(UPDATE list_imports[\s\S]*?WHERE id = \?)`/)[1];
  for (const id of ["cancel","resume"]) db.prepare(sql).run(id);
  const canceled=db.prepare("SELECT * FROM list_imports WHERE id='cancel'").get();
  const resume=db.prepare("SELECT * FROM list_imports WHERE id='resume'").get();
  assert.equal(canceled.status,"canceled");assert.equal(canceled.cancel_requested,1); assert.ok(canceled.finished_at);
  assert.equal(resume.status,"scheduled");assert.equal(resume.cancel_requested,0);assert.equal(resume.start_page,4);
  db.close();
});

async function classifierFixture(state, { pin = false, captcha = false, wrong = false, form = false } = {}) {
  const s = await readFile(new URL("../lib/linkedin/session.ts", import.meta.url), "utf8");
  const { stripTypeScriptTypes } = await import("node:module");
  const src = s.slice(s.indexOf("async function classifyLoginState("), s.indexOf("export async function startHeadlessLogin"));
  let now = 0;
  const logs = [];
  const classify = new Function("trustedLoginPage", "PIN_SELECTOR", "Date", "console",
    stripTypeScriptTypes(src) + ";return classifyLoginState;")(
    () => state, "fixture-pin", { now: () => now }, { log: (...args) => logs.push(args.join(" ")) });
  const page = {
    url: () => "https://example.invalid/PRIVATE_FIXTURE",
    locator: selector => selector.includes("password") ? { count: async () => Number(form) } : ({ first: () => ({ count: async () => Number(pin), isVisible: async () => pin }), count: async () => Number(captcha) }),
    getByText: () => ({ count: async () => Number(wrong) }),
    waitForTimeout: async ms => { now += ms; },
  };
  return { result: await classify(page), logs, now };
}

test("unconfirmed authentication reports a bounded observation timeout without private page data", async () => {
  const { result, logs, now } = await classifierFixture("other");
  assert.equal(result.status, "error");
  assert.match(result.message, /did not confirm authentication/);
  assert.match(result.message, /No automatic retry/);
  assert.ok(now >= 20_000 && now <= 20_800);
  assert.match(logs.join(" "), /outcome=observation_timeout/);
  assert.doesNotMatch(JSON.stringify({ result, logs }), /PRIVATE_FIXTURE/);
});

test("a sign-in form left open is reported as a refused login", async () => {
  const { result, logs } = await classifierFixture("other", { form: true });
  assert.equal(result.status, "error"); assert.match(result.message, /Existing session/); assert.match(logs.join(" "), /form=open/);
});

test("an unidentified checkpoint never guesses app approval", async () => {
  const { result, logs } = await classifierFixture("checkpoint");
  assert.equal(result.status, "error");
  assert.match(result.message, /directly with LinkedIn/);
  assert.match(logs.join(" "), /outcome=unconfirmed_checkpoint/);
});

test("page outcomes are classified without exposing page data", async () => {
  for (const [state, options, expected] of [
    ["checkpoint", { pin: true }, "otp"],
    ["checkpoint", { captcha: true }, "captcha"],
    ["untrusted", { pin: true }, "error"],
    ["other", { wrong: true }, "error"],
    ["authenticated", {}, "authenticated"],
  ]) {
    const { result, logs } = await classifierFixture(state, options);
    assert.equal(result.kind || result.status, expected);
    assert.doesNotMatch(JSON.stringify({ result, logs }), /PRIVATE_FIXTURE/);
  }
});

test("terminal login failure resets the dialog and keeps the failure visible", async () => {
  const s = await readFile(new URL("../pages/settings.tsx", import.meta.url), "utf8");
  const handler = s.slice(s.indexOf("async function submitLogin("), s.indexOf("async function refresh()"));
  assert.match(handler, /catch \(error\) \{[\s\S]*setAuthError\(/);
  assert.match(s, /role="alert"[^>]*>\{authError\}/);
});

test("unexpected sign-in destination stops before credential handling and closes context", async () => {
  const s = await readFile(new URL("../lib/linkedin/session.ts", import.meta.url), "utf8");
  const { stripTypeScriptTypes } = await import("node:module");
  const src = s.slice(s.indexOf("export async function startHeadlessLogin"), s.indexOf("export async function submitLoginChallenge")).replace(/^export /, "");
  let closed = 0, accessed = 0;
  const logs = [];
  const page = {
    goto: async () => {},
    url: () => "https://example.invalid/PRIVATE_FIXTURE",
    locator: () => { accessed++; throw Error("must not access form"); },
  };
  const ctx = { newPage: async () => page, close: async () => { closed++; } };
  const run = new Function("sweepPendingLogins", "clearPendingLogin", "getBrowser", "contextOptions", "trustedLoginPage", "console",
    stripTypeScriptTypes(src) + ";return startHeadlessLogin;")(
    () => {}, async () => {}, async () => ({ newContext: async () => ctx }), () => ({}), () => "untrusted", { log: (...args) => logs.push(args.join(" ")) });
  const result = await run("PRIVATE_ACCOUNT", "PRIVATE_EMAIL", "PRIVATE_PASSWORD");
  assert.equal(result.status, "error");
  assert.equal(accessed, 0);
  assert.equal(closed, 1);
  assert.match(logs.join(" "), /outcome=unexpected_initial_page/);
  assert.doesNotMatch(JSON.stringify({ result, logs }), /PRIVATE_/);
});
