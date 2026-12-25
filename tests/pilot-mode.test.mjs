// The client pilot: nothing can reach a lead, use a server LinkedIn session or call Apollo.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { everyoneAllowed, providersAllowed, refusedHere, sendingAllowed } from "../lib/limits.ts";
import { blockedInPilot, pilotMode } from "../lib/pilot.ts";
const read = path => readFileSync(new URL("../" + path, import.meta.url), "utf8");
const pilot = work => { process.env.LINKI_PILOT = "enabled"; try { work(); } finally { delete process.env.LINKI_PILOT; } };
const server = ["/api/accounts/a/login", "/api/accounts/a/authenticate", "/api/accounts/a/li-stats", "/api/accounts/a/sync-accepted", "/api/lists/a/import", "/api/lists/a/enrich", "/api/lists/a/sync-status", "/api/targets/a/profile-scrape"];
const providers = ["/api/lists/a/import-apollo", "/api/lists/a/apollo-enrich", "/api/integrations/apollo-lists"];
const sends = ["/api/targets/a/emails", "/api/runs", "/api/runs/a/start", "/api/runs/a/retry", "/api/runs/a/enroll",
  "/api/inbox/reply", "/api/inbox/check", "/api/email-accounts/a/send-test", "/api/email-accounts/a/test"], outward = [...server, ...providers, ...sends];
const SWITCHES = { LINKI_SENDING: sendingAllowed, LINKI_PROVIDERS: providersAllowed, LINKI_ENRICH_EVERYONE: everyoneAllowed };
const refused = (method, path) => blockedInPilot(method, path) || refusedHere(method, path) !== null;
const turnOff = () => { for (const name of Object.keys(SWITCHES)) delete process.env[name]; };
test("the pilot is on only with the exact value", () => {
  for (const value of ["", "1", "true", "ENABLED"]) { process.env.LINKI_PILOT = value; assert.equal(pilotMode(), false); }
  delete process.env.LINKI_PILOT;
  for (const path of server) assert.equal(blockedInPilot("POST", path), false, path);
});
test("without a setting nothing may leave, and each setting opens only its own part", () => {
  turnOff();
  for (const path of [...providers, ...sends]) assert.ok(refusedHere("POST", path), path);
  for (const [name, allowed] of Object.entries(SWITCHES)) {
    for (const value of ["", "1", "true", "Enabled", "enabled "]) { process.env[name] = value; assert.equal(allowed(), false, `${name}=${value}`); }
    process.env[name] = "enabled";
    assert.deepEqual(Object.values(SWITCHES).map(f => f()), Object.keys(SWITCHES).map(other => other === name), name);
    for (const path of sends) assert.equal(refusedHere("POST", path) === null, name === "LINKI_SENDING", path);
    for (const path of providers) assert.equal(refusedHere("POST", path) === null, name === "LINKI_PROVIDERS", path);
    pilot(() => { assert.equal(allowed(), false, "the pilot keeps it off"); for (const path of outward) assert.ok(refused("POST", path), path); });
    turnOff();
  }
  for (const path of ["/api/runs", "/api/targets/a/emails"]) assert.equal(refusedHere("GET", path), null, "reading stays possible");
});
test("everything that contacts someone is refused in the pilot", () => pilot(() => {
  for (const path of outward) { assert.equal(refused("POST", path), true, path); assert.equal(refused("POST", path + "/"), true, path); }
}));
test("reading, drafting, importing files and exporting stay available", () => pilot(() => {
  for (const path of ["/api/lists", "/api/lists/a/browser-jobs", "/api/browser-jobs/a", "/api/accounts/a/browser-stats", "/api/accounts/a/browser-profile", "/api/lists/a/import-csv", "/api/workflows", "/api/templates", "/api/targets"]) assert.equal(refused("POST", path), false, path);
  for (const path of ["/api/runs", "/api/targets/a/emails", "/api/lists/a/export-csv"]) assert.equal(refused("GET", path), false, path);
  assert.equal(refused("PATCH", "/api/runs/a"), false, "a campaign can still be stopped");
}));
test("the pilot guard covers requests, the campaign runner and queued imports", () => {
  assert.match(read("proxy.ts"), /if \(await isAuthenticated\(req\)\) \{[\s\S]{0,320}if \(blockedInPilot\(req\.method, path\)\) return denied\(403[\s\S]{0,120}refusedHere\(req\.method, path\)/);
  const first = (path, start, ...order) => { const text = read(path), at = order.map(part => text.indexOf(part, text.indexOf(start))); assert.ok(at.every((n, k) => n > 0 && (k === 0 || n > at[k - 1])), `${path}: ${order[0]} comes first`); };
  first("proxy.ts", "export async function proxy(", 'if (req.nextUrl.pathname.includes("%")) return denied(400', "const path = pagePath(");
  first("lib/email/sender.ts", "export async function sendEmail(", "if (!sendingAllowed()) throw new Error(SENDING_OFF)", "createTransport(");
  assert.match(read("lib/linkedin/runner.ts"), /if \(pilotMode\(\)\) \{ pauseForPilot\(\); return; \}[\s\S]*?globalLoop\(\)/);
  first("lib/linkedin/runner.ts", "async function ensureApolloEnriched(", "if (!providersAllowed()) return;", "SELECT api_key FROM integrations");
  first("lib/linkedin/runner.ts", "export async function tick(", "if (!sendingAllowed()) { pauseUnsent(db); return; }", "activeRunsNow(db)");
  assert.match(read("lib/import-jobs.ts"), /function processScheduledImports[^\n]*\{[\s\S]{0,120}if \(pilotMode\(\)\) return;/);
});
