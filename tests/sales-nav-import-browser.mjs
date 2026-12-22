// Drives the real Sales Navigator list importer in Chromium. Every request is answered by a
// local fixture or aborted, so no LinkedIn page is ever contacted.
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { scrapeNavigatorUrl } from "../lib/linkedin/scraper.ts";

const LIST = "https://www.linkedin.com/sales/lists/people/7000000000000000001";
const lead = i => ({
  entityUrn: `urn:li:fs_salesProfile:(FIXTURE${i},NAME_SEARCH,tok${i})`, objectUrn: `urn:li:member:${i}`,
  firstName: "Lead", lastName: String(i), fullName: `Lead ${i}`, geoRegion: "London", degree: 2,
  currentPositions: [{ current: true, title: "Director", companyName: `Company ${i}` }],
});
const browser = await chromium.launch({ headless: true, executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH });
try {
  const js = code => ({ contentType: "text/html", body: `<main></main><script>${code}</script>` });
  // ready: the list opens at once. slow: sign-in and contract pages forward on their own after 17s.
  // one/two: the contract page waits for a choice between that many contracts. drop: first load fails.
  const open = async mode => {
    const ctx = await browser.newContext({ serviceWorkers: "block" });
    let entered = mode === "ready", visits = 0;
    const list = url => { entered = true; return `location.replace(${JSON.stringify(url)})`; };
    await ctx.route("**/*", route => {
      const url = new URL(route.request().url());
      if (url.pathname.includes("salesApiPeopleSearch")) {
        return mode === "refused" ? route.fulfill({ status: 403, body: "" })
          : route.fulfill({ json: { elements: [...Array.from({ length: 25 }, (_, i) => lead(i + 1)), lead(1)], paging: { total: 25, count: 25, start: 0 } } });
      }
      if (url.pathname.startsWith("/sales/lists/people/")) {
        visits++;
        if (mode === "down" || (mode === "drop" && visits === 1)) return route.abort();
        if (entered || mode === "drop" || mode === "refused" || ctx.chosen) return route.fulfill(js("fetch('/sales-api/salesApiPeopleSearch?q=list')"));
        return route.fulfill(js(`location.replace("/sales/${mode === "slow" ? "login" : mode === "ended" ? "login?ended" : "contract-chooser"}")`));
      }
      if (url.pathname === "/sales/login") return route.fulfill(js(mode === "ended" ? "" : "setTimeout(() => location.replace('/sales/contract-chooser'), 9000)"));
      if (url.pathname === "/sales/contract-chooser") {
        if (mode === "slow") return route.fulfill(js(`setTimeout(() => { ${list(LIST)} }, 8000)`));
        const button = '<button onclick="location.href=\'/choose\'">Contract</button>';
        return route.fulfill({ contentType: "text/html", body: `<main>${button.repeat(mode === "two" ? 2 : 1)}</main>` });
      }
      if (url.pathname === "/choose") { ctx.chosen = true; return route.fulfill(js(`location.replace("${LIST}")`)); }
      return route.abort();
    });
    return ctx;
  };
  const pages = [];
  const run = async (mode, options) => scrapeNavigatorUrl(await open(mode), LIST, options);
  const [ok, ...arrived] = await Promise.all([
    run("ready", { onPage: (rows, n) => { pages.push([n, rows.length]); } }),
    run("slow"), run("one"), run("drop"),
    assert.rejects(run("ended"), /re-authentication/),
    ...[["two", /choose between 2 .*session was kept/], ["down", /did not load .*session was kept/], ["refused", /HTTP 403.*session was kept/]]
      .map(([mode, reason]) => assert.rejects(run(mode), error => reason.test(error.message) && !/re-authentication/.test(error.message))),
  ]);
  for (const result of arrived.slice(0, 3)) assert.equal(result.profiles.length, 25);
  assert.equal(ok.knownTotal, 25); assert.equal(ok.exhausted, true);
  assert.equal(ok.profiles.length, 25, "duplicate lead dropped");
  assert.deepEqual(pages, [[1, 25]]);
  const { salesNavUrl, fullName, title, company, location } = ok.profiles[0];
  assert.deepEqual({ salesNavUrl, fullName, title, company, location }, {
    salesNavUrl: "https://www.linkedin.com/sales/lead/FIXTURE1,NAME_SEARCH,tok1",
    fullName: "Lead 1", title: "Director", company: "Company 1", location: "London" });
  await assert.rejects(scrapeNavigatorUrl(null, "https://example.com/list"), /Unrecognized/);
  console.log("PASS: 25-lead import, slow sign-in, contract page, dropped load, ended session and bad link");
} finally { await browser.close(); }
