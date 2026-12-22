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
  const open = async signedIn => {
    const ctx = await browser.newContext({ serviceWorkers: "block" });
    await ctx.route("**/*", route => {
      const url = new URL(route.request().url());
      if (url.pathname.includes("salesApiPeopleSearch")) {
        return route.fulfill({ json: { elements: [...Array.from({ length: 25 }, (_, i) => lead(i + 1)), lead(1)], paging: { total: 25, count: 25, start: 0 } } });
      }
      if (url.pathname.startsWith("/sales/lists/people/")) {
        return route.fulfill({ contentType: "text/html", body: signedIn ? "<script>fetch('/sales-api/salesApiPeopleSearch?q=list')</script>" : "Sign in" });
      }
      return route.abort();
    });
    return ctx;
  };
  const pages = [];
  const [ok] = await Promise.all([
    scrapeNavigatorUrl(await open(true), LIST, { onPage: (rows, n) => { pages.push([n, rows.length]); } }),
    assert.rejects(scrapeNavigatorUrl(await open(false), LIST), /re-authentication/),
  ]);
  assert.equal(ok.knownTotal, 25); assert.equal(ok.exhausted, true);
  assert.equal(ok.profiles.length, 25, "duplicate lead dropped");
  assert.deepEqual(pages, [[1, 25]]);
  const { salesNavUrl, fullName, title, company, location } = ok.profiles[0];
  assert.deepEqual({ salesNavUrl, fullName, title, company, location }, {
    salesNavUrl: "https://www.linkedin.com/sales/lead/FIXTURE1,NAME_SEARCH,tok1",
    fullName: "Lead 1", title: "Director", company: "Company 1", location: "London" });
  await assert.rejects(scrapeNavigatorUrl(null, "https://example.com/list"), /Unrecognized/);
  console.log("PASS: 25-lead list import, duplicate removal, expired session and bad link");
} finally { await browser.close(); }
