import test from "node:test";
import assert from "node:assert/strict";
import { waitForStatsSync } from "../lib/stats-sync-client.ts";
import { createSyncJobs } from "../lib/stats-sync-jobs.ts";

const id="a".repeat(36);
const readSyncResponse=response=>waitForStatsSync(async()=>response,async()=>{throw Error("unexpected poll")});
test("HTML gateway failures never become JSON parser errors", async () => {
  await assert.rejects(readSyncResponse(new Response("<html>Bad gateway</html>", {status:502,headers:{"content-type":"text/html"}})), /502/);
});
test("successful HTML, malformed JSON and invalid stats fail closed", async () => {
  for (const body of ["<html>Login</html>", "{", "{}"]) {
    await assert.rejects(readSyncResponse(new Response(body,{headers:{"content-type":"application/json"}})));
  }
});
test("valid stats including zero are accepted", async () => {
  const stats={connections:0,pending:2,profile_views:3};
  assert.deepEqual(await readSyncResponse(Response.json({id,state:"complete",stats})),stats);
});
test("sync returns pending before work completes; duplicate calls do not start another job", async () => {
  const jobs=createSyncJobs();
  let finish;
  let calls=0;
  const start=()=>{calls++;return new Promise(resolve=>{finish=resolve})};
  const first=jobs.start("account-a",start);
  assert.equal(first.state,"pending");
  assert.deepEqual(jobs.start("account-a",start),first);
  assert.equal(jobs.start("account-b",start).state,"busy");
  await Promise.resolve();
  assert.equal(calls,1);
  assert.equal(jobs.get("account-b",first.id),null);
  finish({connections:1,pending:2,profile_views:3});
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(jobs.get("account-a",first.id),{id:first.id,state:"complete",stats:{connections:1,pending:2,profile_views:3}});
});
test("failure is reported without leaking exception content; new jobs can run", async () => {
  const jobs=createSyncJobs();
  const first=jobs.start("a",async()=>{throw Error("secret fixture")});
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(jobs.get("a",first.id),{id:first.id,state:"failed"});
  assert.equal(jobs.start("b",async()=>({connections:0,pending:0,profile_views:0})).state,"pending");
});


test("client starts once and polls until completion", async () => {
  let starts=0,polls=0;
  const stats={connections:4,pending:5,profile_views:6};
  const result=await waitForStatsSync(
    async()=>{starts++;return Response.json({id,state:"pending"},{status:202})},
    async jobId=>{assert.equal(jobId,id);polls++;return Response.json(polls===2?{id,state:"complete",stats}:{id,state:"pending"})},
    async()=>{},
  );
  assert.deepEqual(result,stats);
  assert.equal(starts,1);
  assert.equal(polls,2);
});
test("failed and expired jobs do not retry the POST", async () => {
  for (const response of [Response.json({id,state:"failed"}),Response.json({}, {status:404}),Response.json({id:"b".repeat(36),state:"pending"})]) {
    let starts=0;
    await assert.rejects(waitForStatsSync(
      async()=>{starts++;return Response.json({id,state:"pending"},{status:202})},
      async()=>response,async()=>{},
    ));
    assert.equal(starts,1);
  }
});
test("polling is bounded, with no repeat POST", async () => {
  let starts=0,polls=0;
  await assert.rejects(waitForStatsSync(
    async()=>{starts++;return Response.json({id,state:"pending"},{status:202})},
    async()=>{polls++;return Response.json({id,state:"pending"})},async()=>{},
  ), /still running/);
  assert.equal(starts,1);
  assert.equal(polls,90);
});

test("sidebar navigation does not issue a speculative burst on initial render", async () => {
  const {readFile}=await import("node:fs/promises");
  const source=await readFile(new URL("../components/layout/Sidebar.tsx",import.meta.url),"utf8");
  const links=[...source.matchAll(/<Link\s+([\s\S]*?)>\s*\n/g)];
  assert.ok(links.length>0);
  assert.equal(links.length,source.split("<Link").length-1);
  for (const [,props] of links) assert.match(props,/prefetch=\{false\}/);
});

test("redirect loops report a safe actionable error without automatic retries", async () => {
  const jobs=createSyncJobs();
  const initial=jobs.start("test", async()=>{throw Error("page.goto ERR_TOO_MANY_REDIRECTS secret fixture")});
  await new Promise(resolve=>setImmediate(resolve));
  const failed=jobs.get("test",initial.id);
  assert.deepEqual(failed,{id:initial.id,state:"failed",reason:"redirect"});
  let starts=0;
  await assert.rejects(waitForStatsSync(
    async()=>{starts++;return Response.json(initial,{status:202})},
    async()=>Response.json(failed),async()=>{},
  ), /Check the connected account in Settings/);
  assert.equal(starts,1);
});
