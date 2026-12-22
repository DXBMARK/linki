// The Linki browser extension on its own: what it reads from a lead list and how it stops.
import assert from "node:assert/strict";
import { readBrowserImport } from "../lib/linkedin/browser-leads.ts";
import { LIST, STATS, browserWith } from "./fixtures/extension-browser.mjs";

async function importsList() {
  const list = await browserWith({ total: 27 });
  try {
    const version = await list.linki.evaluate(() => new Promise(resolve => {
      window.addEventListener("message", ({ data, origin }) => { if (origin === location.origin && data?.type === "ready") resolve(data.version); });
      window.postMessage({ from: "linki-page", type: "ping" }, location.origin);
    }));
    assert.match(version, /^\d+\.\d+\.\d+$/);

    const full = await list.run(LIST);
    assert.equal(full.error, undefined);
    assert.equal(full.total, 27); assert.equal(full.page, 2); assert.equal(full.leads.length, 27);
    assert.deepEqual(full.leads[0], { url: "https://www.linkedin.com/sales/lead/ACwAAFIXTURE1,NAME_SEARCH,tok1", name: "Lead 1", degree: 2, title: "Director 1", company: "Company 1", location: "London, England" });
    assert.equal(full.leads[1].company, null, "a lead without an account has no company");
    assert.equal(list.linkedInTabs(), 0, "the LinkedIn tab is closed after the import");
    const stored = readBrowserImport({ url: LIST, leads: full.leads, total: full.total, page: full.page, error: null });
    assert.equal(stored?.profiles.length, 27, "Linki accepts what the extension sends");

    const limited = await list.run(LIST, 10);
    assert.equal(limited.leads.length, 10); assert.match(limited.error, /import limit after 10 leads/);

    for (const url of ["https://www.linkedin.com/in/someone", "https://www.linkedin.com.example/sales/lists/people/7000000000000000001", "javascript:alert(1)"]) {
      const refused = await list.run(url);
      assert.equal(refused.leads.length, 0); assert.match(refused.error, /Paste the link/);
    }
    const closing = list.context.waitForEvent("page").then(async page => { await page.waitForLoadState(); await page.close(); });
    const closed = await list.run(LIST); await closing;
    assert.match(closed.error, /tab was closed/);

    const stats = await list.ask({ type: "stats" });
    assert.deepEqual(stats, { from: "linki-extension", type: "done", profile: "meridian-owner", ...STATS, steps: ["reading"] });
    assert.equal(list.linkedInTabs(), 0, "the LinkedIn tab is closed after the sync");
  } finally { await list.context.close(); }
}
async function waitsForSignIn() {
  const signedOut = await browserWith({ total: 5, signIn: "needed" });
  try {
    const result = await signedOut.run(LIST);
    assert.equal(result.error, undefined); assert.equal(result.leads.length, 5);
    assert.deepEqual(result.steps, ["sign-in", "reading"]);
  } finally { await signedOut.context.close(); }
}
async function statsWaitForSignIn() {
  const signedOut = await browserWith({ total: 5, signIn: "needed" });
  try {
    const stats = await signedOut.ask({ type: "stats" });
    assert.equal(stats.error, undefined); assert.equal(stats.profile, "meridian-owner");
    assert.deepEqual(stats.steps, ["sign-in", "reading"]);
  } finally { await signedOut.context.close(); }
}
await importsList();
await waitsForSignIn();
await statsWaitForSignIn();
console.log("PASS extension: two pages, limit, refused links, closed tab, account counters, sign-in wait");
