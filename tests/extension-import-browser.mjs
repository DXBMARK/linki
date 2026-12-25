// The Linki browser extension on its own: what it reads, whose account it reads as, and how it stops.
import assert from "node:assert/strict";
import { readBrowserBatch } from "../lib/linkedin/browser-leads.ts";
import { readBrowserStats } from "../lib/linkedin/browser-stats.ts";
import { LIST, STATS, browserWith } from "./fixtures/extension-browser.mjs";

const OWNER = "meridian-owner";
const list = (change = {}) => ({ op: "list", profile: OWNER, url: LIST, start_page: 1, ...change });
async function withBrowser(options, work) {
  const browser = await browserWith(options);
  try { await work(browser); } finally { await browser.context.close(); }
}

await withBrowser({ total: 27 }, async ({ linki, ask, context, linkedInTabs }) => {
  const ready = await linki.evaluate(() => new Promise(resolve => {
    window.addEventListener("message", ({ data, origin }) => { if (origin === location.origin && data?.type === "ready") resolve(data); });
    window.postMessage({ from: "linki-page", type: "ping" }, location.origin);
  }));
  assert.match(ready.version, /^\d+\.\d+\.\d+$/); assert.equal(ready.protocol, 2);

  const full = await ask(list());
  assert.equal(full.error, undefined); assert.deepEqual(full.steps, ["reading", "checking"]);
  assert.deepEqual(full.batches.map(b => [b.page, b.total, b.leads.length]), [[1, 27, 25], [2, 27, 2]]);
  assert.deepEqual(full.checks.map(c => [c.profile, c.last]), [[OWNER, true]]);
  assert.deepEqual(full.batches[0].leads[0], { url: "https://www.linkedin.com/sales/lead/ACwAAFIXTURE1,NAME_SEARCH,tok1", name: "Lead 1", degree: 2, title: "Director 1", company: "Company 1", location: "London, England" });
  assert.equal(full.batches[0].leads[1].company, null, "a lead without an account has no company");
  for (const batch of full.batches) assert.equal(readBrowserBatch(batch)?.profiles.length, batch.leads.length, "Linki accepts what the extension sends");
  assert.equal(linkedInTabs(), 0, "the LinkedIn tab is closed afterwards");

  const resumed = await ask(list({ start_page: 2 }));
  assert.deepEqual(resumed.batches.map(b => b.page), [2], "a continued read starts where it stopped");
  const limited = await ask(list(), "limit");
  assert.equal(limited.stopped, "limit"); assert.equal(limited.checks[0].last, false, "a limited read is never the last page");
  assert.match((await ask(list(), "refuse")).error, /Refused by the fixture/);

  const other = await ask(list({ profile: "someone-else" }));
  assert.equal(other.code, "other-account"); assert.equal(other.batches.length, 0, "the list is not opened for another account");
  for (const change of [{ url: "https://www.linkedin.com/in/someone" }, { url: "https://www.linkedin.com.example/sales/lists/people/7000000000000000001" }, { url: "javascript:alert(1)" }, { start_page: 0 }])
    assert.match((await ask(list(change))).error, /Paste the link/);
  assert.match((await ask({ op: "constructor" })).error, /does not know this step/);

  const closing = context.waitForEvent("page").then(async page => { await page.waitForLoadState(); await page.close(); });
  const closed = await ask(list()); await closing;
  assert.match(closed.error, /tab was closed/);

  assert.equal((await ask({ op: "identify" })).profile, OWNER);
  const stats = await ask({ op: "stats", profile: OWNER });
  assert.deepEqual({ ...readBrowserStats(stats) }, { profile: OWNER, ...STATS, period: "Past 90 days" });
  assert.equal(linkedInTabs(), 0, "the LinkedIn tab is closed after the sync");
});
console.log("ok reads, limits, refusals and account numbers");

await withBrowser({ total: 5, agree: false }, async ({ ask, welcomePages, linkedInTabs }) => {
  for (const request of [list(), { op: "identify" }, { op: "stats", profile: OWNER }]) {
    const refused = await ask(request); assert.equal(refused.code, "consent"); assert.equal(refused.batches.length, 0);
  }
  for (let i = 0; i < 50 && !welcomePages().length; i++) await new Promise(done => setTimeout(done, 100));
  assert.equal(welcomePages().length, 1, "its page opens, once"); const [welcome] = welcomePages();
  assert.equal(linkedInTabs(), 0, "LinkedIn is not opened before the person agrees");
  await welcome.getByRole("button", { name: "Agree and turn on" }).click(); await welcome.getByText("The extension is on.").waitFor();
  assert.equal((await ask({ op: "identify" })).profile, OWNER);
  await welcome.getByRole("button", { name: "Turn off" }).click(); await welcome.getByText("The extension is off.").waitFor();
  assert.equal((await ask({ op: "identify" })).code, "consent", "turning it off stops it again");
});
console.log("ok nothing is read before the person agrees");

// LinkedIn may leave /in/me/ in the address bar. Then only the owner's own edit link names the profile.
await Promise.all([
  withBrowser({ total: 5, ownPage: "stays" }, async ({ ask }) => {
    assert.equal((await ask({ op: "identify" })).profile, OWNER);
    const read = await ask(list()); assert.equal(read.error, undefined); assert.equal(read.batches.flatMap(b => b.leads).length, 5);
    const other = await ask(list({ profile: "somebody-else" })); assert.equal(other.code, "other-account"); assert.equal(other.batches.length, 0, "another person's profile is still refused");
  }),
  withBrowser({ total: 5, ownPage: "silent" }, async ({ ask }) => {
    const unknown = await ask(list()); assert.equal(unknown.code, "unreadable"); assert.equal(unknown.batches.length, 0, "nothing is read for a profile that cannot be named");
  }),
]);
console.log("ok the profile page that keeps its /in/me/ address");

let current = OWNER;
await withBrowser({ total: 27, profile: () => current, onList: page => { if (page === 2) current = "someone-else"; } }, async ({ ask }) => {
  const switched = await ask(list());
  assert.equal(switched.code, "other-account"); assert.deepEqual(switched.checks.map(c => c.profile), ["someone-else"], "Linki is told who is signed in now");
});
current = OWNER;
await withBrowser({ total: 5, profile: () => current, counter: path => { if (path.startsWith("/analytics")) current = "someone-else"; return "<h1>2,315 connections</h1><button>People 8</button><p>197</p><div>197 Profile viewers</div>"; } }, async ({ ask }) => {
  const stats = await ask({ op: "stats", profile: OWNER });
  assert.equal(stats.code, "other-account"); assert.equal(stats.connections, undefined, "numbers of a mixed read are not handed over");
});
console.log("ok account switch during a list and during the numbers");

await withBrowser({ total: 27, onList: page => (page === 2 ? "signed-out" : undefined) }, async ({ ask }) => {
  const out = await ask(list());
  assert.equal(out.code, "signed-out"); assert.equal(out.checks.length, 0, "nothing read before the sign-in is confirmed");
});
await withBrowser({ total: 5, counter: () => "<h1>1.2K connections</h1><h2>500+ connections</h2><h3>1,2 connections</h3>" }, async ({ ask }) => {
  assert.match((await ask({ op: "stats", profile: OWNER })).error, /exact number of connections/);
});
console.log("ok sign-in during a read, rounded numbers refused");

await withBrowser({ total: 5, signIn: "needed" }, async ({ ask }) => {
  const result = await ask(list());
  assert.equal(result.error, undefined); assert.equal(result.batches[0].leads.length, 5); assert.deepEqual(result.steps, ["sign-in", "reading", "checking"]);
});
console.log("PASS extension: pages, continue, limit, refusals, account switch, sign-out, rounded numbers, sign-in wait");
