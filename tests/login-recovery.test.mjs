import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("login does not parse a gateway response before checking it; loading resets on every path", async () => {
  const s=await readFile(new URL("../pages/settings.tsx",import.meta.url),"utf8");
  const handler=s.slice(s.indexOf("async function submitLogin("),s.indexOf("async function refresh()",s.indexOf("async function submitLogin(")));
  assert.match(handler,/waitForLoginJob\(/);
  assert.match(handler,/finally\s*\{[\s\S]*setAuthLoading\(false\)/);
  assert.doesNotMatch(handler,/await res\.json\(\)/);
});
test("login POST returns a job instead of holding the request open", async () => {
  const s=await readFile(new URL("../pages/api/accounts/[id]/login.ts",import.meta.url),"utf8");
  assert.match(s,/res\.status\(202\)\.json\(job\)/);
  assert.match(s,/jobs\.get\(token\.sub, id, req\.query\.job\)/);
  assert.doesNotMatch(s,/res\.json\(await (startHeadlessLogin|submitLoginChallenge|awaitLoginApproval)/);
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
  const create=new Function("launchLinkedinBrowser",stripTypeScriptTypes("let browser = null; let browserLaunch = null; const HEADLESS = true; "+src)+";return getBrowser;");
  let calls=0, resolve, reject;
  const get=create(()=>{calls++;return new Promise((r,j)=>{resolve=r;reject=j})});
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
