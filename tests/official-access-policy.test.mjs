import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { linkedinBrowserAutomationAvailable, requireLinkedInBrowserAutomation, blockedLinkedInOperation } from "../lib/linkedin/access-policy.ts";
test("official sign-in cannot enable legacy browser automation", () => {
  assert.equal(linkedinBrowserAutomationAvailable(), false);
  assert.throws(requireLinkedInBrowserAutomation, /approved official API/);
});
test("legacy operations fail closed; official sign-in and local data operations remain available", () => {
  for (const path of ["/api/accounts/a/li-stats","/api/accounts/a/sync-accepted","/api/lists/a/import","/api/lists/a/enrich","/api/lists/a/sync-status","/api/targets/a/profile-scrape","/api/runs","/api/runs/a/start","/api/runs/a/retry","/api/runs/a/enroll"]) {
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
    assert.match(session,new RegExp("function "+name+"\\([^\\n]*\\{\\s*requireLinkedInBrowserAutomation\\(\\);"));
  }
  assert.match(read("lib/import-jobs.ts"),/\{\s*requireLinkedInBrowserAutomation\(\);\s*cancelImportsForList/);
  assert.match(read("lib/import-jobs.ts"),/function processScheduledImports[^\n]*\{\s*if \(!linkedinBrowserAutomationAvailable\(\)\) return/);
  assert.match(read("lib/linkedin/runner.ts"),/if \(!linkedinBrowserAutomationAvailable\(\)\) return;[\s\S]*?globalLoop\(\)/);
  assert.match(read("pages/api/runs/[id]/index.ts"),/!linkedinBrowserAutomationAvailable\(\) && !\["paused", "stopped", "canceled"\]\.includes\(status\)/);
  assert.match(read("proxy.ts"),/if \(await isAuthenticated\(req\)\) \{\s*if \(blockedLinkedInOperation\(req.method, path\)\) return denied\(403/);
});
