import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { linkedinBrowserAutomationAvailable, requireLinkedInBrowserAutomation, blockedLinkedInOperation, blockedServerSession, linkedinServerAvailable, requireLinkedInServer } from "../lib/linkedin/access-policy.ts";
delete process.env.LINKI_LINKEDIN_AUTOMATION; delete process.env.LINKI_LINKEDIN_SERVER;
const enabled = work => { process.env.LINKI_LINKEDIN_AUTOMATION = "enabled"; try { work(); } finally { delete process.env.LINKI_LINKEDIN_AUTOMATION; } };
test("automation is off unless the server opts in with the exact value", () => {
  for (const value of [undefined, "", "1", "true", "ENABLED", "enabled "]) {
    if (value === undefined) delete process.env.LINKI_LINKEDIN_AUTOMATION; else process.env.LINKI_LINKEDIN_AUTOMATION = value;
    assert.equal(linkedinBrowserAutomationAvailable(), false, String(value));
    assert.throws(requireLinkedInBrowserAutomation, /turned off/);
  }
  enabled(() => { assert.equal(linkedinBrowserAutomationAvailable(), true); requireLinkedInBrowserAutomation(); });
});
test("the switch opens every gated operation together", () => enabled(() => {
  for (const path of ["/api/accounts/a/login","/api/accounts/a/authenticate","/api/accounts/a/li-stats","/api/lists/a/import","/api/targets/a/profile-scrape","/api/runs","/api/runs/a/start"])
    assert.equal(blockedLinkedInOperation("POST",path),false,path);
}));
test("a LinkedIn session on the server is a second choice; reading in the browser and email go on without it", () => enabled(() => {
  const session = ["/api/accounts/a/login","/api/accounts/a/authenticate","/api/accounts/a/li-stats","/api/accounts/a/sync-accepted","/api/lists/a/import","/api/lists/a/enrich","/api/lists/a/sync-status","/api/targets/a/profile-scrape"];
  for (const value of [undefined, "", "1", "true"]) {
    if (value !== undefined) process.env.LINKI_LINKEDIN_SERVER = value;
    assert.equal(linkedinServerAvailable(), false); assert.throws(requireLinkedInServer, /from the server are turned off/);
    for (const path of session) { assert.equal(blockedServerSession("POST", path), true, path); assert.equal(blockedServerSession("POST", path + "/"), true, path); }
  }
  for (const path of ["/api/accounts/a/browser-stats","/api/accounts/a/browser-profile","/api/lists/a/browser-jobs","/api/browser-jobs/a","/api/runs","/api/runs/a/start","/api/targets/a/emails","/api/inbox/reply","/api/email-accounts/a/test","/api/lists/a/import-apollo","/api/lists/a/enrichment","/api/lists/a/import-csv"]) assert.equal(blockedServerSession("POST", path), false, path);
  assert.equal(blockedServerSession("GET", "/api/accounts/a/li-stats"), false);
  process.env.LINKI_LINKEDIN_SERVER = "enabled";
  try { assert.equal(linkedinServerAvailable(), true); requireLinkedInServer(); for (const path of session) assert.equal(blockedServerSession("POST", path), false, path); }
  finally { delete process.env.LINKI_LINKEDIN_SERVER; }
}));
test("legacy operations fail closed; official sign-in and local data operations remain available", () => {
  for (const path of ["/api/accounts/a/login","/api/accounts/a/authenticate","/api/accounts/a/browser-stats","/api/accounts/a/browser-profile","/api/accounts/a/li-stats","/api/accounts/a/sync-accepted","/api/lists/a/import","/api/lists/a/browser-jobs","/api/browser-jobs/a","/api/lists/a/enrich","/api/lists/a/sync-status","/api/targets/a/profile-scrape","/api/runs","/api/runs/a/start","/api/runs/a/retry","/api/runs/a/enroll"]) {
    assert.equal(blockedLinkedInOperation("POST",path),true,path);
    assert.equal(blockedLinkedInOperation("POST",path+"/"),true,path);
  }
  assert.equal(blockedLinkedInOperation("PATCH","/api/runs/a"),false); // handler permits only stopping/pause
  for (const path of ["/api/linkedin/connect","/api/lists/a/import-csv","/api/lists/a/export-csv","/api/lists/a/import-apollo","/api/imports/a/cancel","/api/targets","/api/lists","/api/companies"]) assert.equal(blockedLinkedInOperation("POST",path),false,path);
  for (const path of ["/api/runs","/api/accounts/a/li-stats","/api/lists/a/import-status"]) assert.equal(blockedLinkedInOperation("GET",path),false,path);
});
test("guards precede browser reuse, work scheduling, and authenticated route dispatch", () => {
  const read = path => readFileSync(new URL("../"+path,import.meta.url),"utf8");
  const session = read("lib/linkedin/session.ts");
  for (const name of ["getBrowser","getOrCreateContext","getSessionContext","getSessionPage"]) {
    assert.match(session,new RegExp("function "+name+"\\([^\\n]*\\{\\s*requireLinkedInServer\\(\\);"));
  }
  assert.match(read("lib/import-jobs.ts"),/\{\s*requireLinkedInServer\(\);\s*cancelImportsForList/);
  assert.match(read("lib/import-jobs.ts"),/function processScheduledImports[^\n]*\{\s*if \(!linkedinServerAvailable\(\)\) return/);
  assert.match(read("lib/linkedin/runner.ts"),/if \(!linkedinBrowserAutomationAvailable\(\)\) return;[\s\S]*?globalLoop\(\)/);
  assert.match(read("pages/api/runs/[id]/index.ts"),/if \(status !== "paused" && status !== "completed"\) return res\.status\(400\)/);
  assert.match(read("proxy.ts"),/if \(blockedInPilot\(req\.method, path\)\) return [^\n]*\n\s*const refused = refusedHere\(req\.method, path\);\n\s*if \(refused\) return denied\(403, refused\);\n\s*if \(blockedServerSession\(req\.method, path\)\) return denied\(403, LINKEDIN_SERVER_OFF\)/);
  assert.match(read("proxy.ts"),/if \(await isAuthenticated\(req\)\) \{\s*if \(fromAnotherSite\(req\)\) return denied\(403, [^\n]*\s*if \(blockedLinkedInOperation\(req.method, path\)\) return denied\(403/);
});
