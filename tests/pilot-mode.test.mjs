// The client pilot: nothing can reach a lead, use a server LinkedIn session or call Apollo.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { blockedInPilot, pilotMode } from "../lib/pilot.ts";
const read = path => readFileSync(new URL("../" + path, import.meta.url), "utf8");
const pilot = work => { process.env.LINKI_PILOT = "enabled"; try { work(); } finally { delete process.env.LINKI_PILOT; } };
const outward = ["/api/accounts/a/login", "/api/accounts/a/authenticate", "/api/accounts/a/li-stats", "/api/accounts/a/sync-accepted", "/api/lists/a/import", "/api/lists/a/enrich", "/api/lists/a/sync-status",
  "/api/lists/a/import-apollo", "/api/lists/a/apollo-enrich", "/api/integrations/apollo-lists", "/api/targets/a/profile-scrape", "/api/targets/a/emails", "/api/runs", "/api/runs/a/start", "/api/runs/a/retry", "/api/runs/a/enroll",
  "/api/inbox/reply", "/api/email-accounts/a/send-test", "/api/email-accounts/a/test"];
test("the pilot is on only with the exact value", () => {
  for (const value of ["", "1", "true", "ENABLED"]) { process.env.LINKI_PILOT = value; assert.equal(pilotMode(), false); }
  delete process.env.LINKI_PILOT;
  for (const path of outward) assert.equal(blockedInPilot("POST", path), false, path);
});
test("everything that contacts someone is refused in the pilot", () => pilot(() => {
  for (const path of outward) { assert.equal(blockedInPilot("POST", path), true, path); assert.equal(blockedInPilot("POST", path + "/"), true, path); }
}));
test("reading, drafting, importing files and exporting stay available", () => pilot(() => {
  for (const path of ["/api/lists", "/api/lists/a/browser-jobs", "/api/browser-jobs/a", "/api/accounts/a/browser-stats", "/api/accounts/a/browser-profile", "/api/lists/a/import-csv", "/api/workflows", "/api/templates", "/api/targets"]) assert.equal(blockedInPilot("POST", path), false, path);
  for (const path of ["/api/runs", "/api/targets/a/emails", "/api/lists/a/export-csv"]) assert.equal(blockedInPilot("GET", path), false, path);
  assert.equal(blockedInPilot("PATCH", "/api/runs/a"), false, "a campaign can still be stopped");
}));
test("the pilot guard covers requests, the campaign runner and queued imports", () => {
  assert.match(read("proxy.ts"), /if \(await isAuthenticated\(req\)\) \{[\s\S]{0,320}if \(blockedInPilot\(req\.method, path\)\) return denied\(403/);
  const first = (path, start, ...order) => { const text = read(path), at = order.map(part => text.indexOf(part, text.indexOf(start))); assert.ok(at.every((n, k) => n > 0 && (k === 0 || n > at[k - 1])), `${path}: ${order[0]} comes first`); };
  first("proxy.ts", "export async function proxy(", 'if (req.nextUrl.pathname.includes("%")) return denied(400', "const path = pagePath(");
  first("lib/email/sender.ts", "export async function sendEmail(", "if (pilotMode()) throw new Error(PILOT_REASON)", "createTransport(");
  assert.match(read("lib/linkedin/runner.ts"), /if \(pilotMode\(\)\) \{ pauseForPilot\(\); return; \}[\s\S]*?globalLoop\(\)/);
  assert.match(read("lib/import-jobs.ts"), /function processScheduledImports[^\n]*\{[\s\S]{0,120}if \(pilotMode\(\)\) return;/);
});
