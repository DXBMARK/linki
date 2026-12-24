// Drives the real Sales Navigator list importer in Chromium. Every request is answered by a
// local fixture or aborted, so no LinkedIn page is ever contacted.
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { scrapeNavigatorUrl } from "../lib/linkedin/scraper.ts";
import { scrapeLinkedInStats } from "../lib/linkedin/li-stats.ts";

const LIST = "https://www.linkedin.com/sales/lists/people/7000000000000000001";
const lead = i => ({
  entityUrn: `urn:li:fs_salesProfile:(FIXTURE${i},NAME_SEARCH,tok${i})`, objectUrn: `urn:li:member:${i}`,
  firstName: "Lead", lastName: String(i), fullName: `Lead ${i}`, geoRegion: "London", degree: 2,
  currentPositions: [{ current: true, title: "Director", companyName: `Company ${i}` }],
});
const browser = await chromium.launch({ headless: true, executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH });
try {
  const html = body => ({ contentType: "text/html", body });
  const PAGE = {
    list: html("<main></main><script>fetch('/sales-api/salesApiPeopleSearch?q=list')</script>"),
    blank: html("<main>Sign in</main>"),
    toLogin: html("<script>location.replace('/sales/login')</script>"),
    toContract: html("<script>location.replace('/sales/contract-chooser')</script>"),
    slowLogin: html("<script>setTimeout(() => location.replace('/sales/contract-chooser'), 9000)</script>"),
    slowContract: html("<script>setTimeout(() => location.replace('/sales/lists/people/7000000000000000001'), 8000)</script>"),
    oneContract: html("<main><button onclick=\"location.href='/choose'\">Contract</button></main>"),
    twoContracts: html("<main><button>Contract A</button><button>Contract B</button></main>"),
    chosen: html("<script>location.replace('/sales/lists/people/7000000000000000001')</script>"),
  };
  // ready: the list opens at once. slow: sign-in and contract pages forward on their own after 17s.
  // one/two: the contract page waits for a choice between that many contracts. drop: first load fails.
  const open = async mode => {
    const ctx = await browser.newContext({ serviceWorkers: "block" });
    let entered = ["ready", "drop", "refused"].includes(mode), visits = 0;
    await ctx.route("**/*", route => {
      const url = new URL(route.request().url());
      if (url.pathname.includes("salesApiPeopleSearch")) {
        return mode === "refused" ? route.fulfill({ status: 403, body: "" })
          : route.fulfill({ json: { elements: [...Array.from({ length: 25 }, (_, i) => lead(i + 1)), lead(1)], paging: { total: 25, count: 25, start: 0 } } });
      }
      if (url.pathname.startsWith("/sales/lists/people/")) {
        visits++;
        if (mode === "down" || (mode === "drop" && visits === 1)) return route.abort();
        return route.fulfill(entered ? PAGE.list : mode === "slow" || mode === "ended" ? PAGE.toLogin : PAGE.toContract);
      }
      if (url.pathname === "/sales/login") return route.fulfill(mode === "ended" ? PAGE.blank : PAGE.slowLogin);
      if (url.pathname === "/sales/contract-chooser") {
        if (mode === "slow") { entered = true; return route.fulfill(PAGE.slowContract); }
        return route.fulfill(mode === "two" ? PAGE.twoContracts : PAGE.oneContract);
      }
      if (url.pathname === "/choose") { entered = true; return route.fulfill(PAGE.chosen); }
      return route.abort();
    });
    return ctx;
  };
  const pages = [];
  const run = async (mode, options) => scrapeNavigatorUrl(await open(mode), LIST, options);
  // Counters render late, in the current ("People 8") and the older ("People (8)") layout.
  const stats = async people => {
    const ctx = await browser.newContext({ serviceWorkers: "block" });
    const late = content => html(`<main hidden>${content}</main><script>setTimeout(() => { document.querySelector("main").hidden = false }, 4000)</script>`);
    await ctx.route("**/*", route => {
      const path = new URL(route.request().url()).pathname;
      return route.fulfill(path.includes("connections") ? late("<h1>2,315 connections</h1>")
        : path.includes("sent") ? late(`<button>${people}</button><span>Sent 2 months ago</span>`)
          : late("<section><p>197</p><p>Profile viewers</p><p>24%</p></section>"));
    });
    return scrapeLinkedInStats(await ctx.newPage());
  };
  const [statsNew, statsOld] = [stats("People 8"), stats("People (8)")];
  const [ok, ...arrived] = await Promise.all([
    run("ready", { onPage: (rows, n) => { pages.push([n, rows.length]); } }),
    run("slow"), run("one"), run("drop"),
    assert.rejects(run("ended"), /re-authentication/),
    ...[["two", /choose between 2 .*session was kept/], ["down", /did not load .*session was kept/], ["refused", /HTTP 403.*session was kept/]]
      .map(([mode, reason]) => assert.rejects(run(mode), error => reason.test(error.message) && !/re-authentication/.test(error.message))),
  ]);
  for (const result of arrived.slice(0, 3)) assert.equal(result.profiles.length, 25);
  for (const result of [statsNew, statsOld]) assert.deepEqual(await result, { connections: 2315, pending: 8, profile_views: 197 });
  assert.equal(ok.knownTotal, 25); assert.equal(ok.exhausted, true);
  assert.equal(ok.profiles.length, 25, "duplicate lead dropped");
  assert.deepEqual(pages, [[1, 25]]);
  const { salesNavUrl, fullName, title, company, location } = ok.profiles[0];
  assert.deepEqual({ salesNavUrl, fullName, title, company, location }, {
    salesNavUrl: "https://www.linkedin.com/sales/lead/FIXTURE1,NAME_SEARCH,tok1",
    fullName: "Lead 1", title: "Director", company: "Company 1", location: "London" });
  await assert.rejects(scrapeNavigatorUrl(null, "https://example.com/list"), /Unrecognized/);
  console.log("PASS: 25-lead import, slow sign-in, contract page, dropped load, ended session, bad link and stats counters");
} finally { await browser.close(); }
