// The panel behind the extension's icon, in both editions, against every answer Linki can give. No real site is contacted.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { cpSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { browserWith } from "./fixtures/extension-browser.mjs";

const source = name => fileURLToPath(new URL(`../${name}`, import.meta.url));
const account = { id: "a", name: "Meridian Owner", profile: "meridian-owner", numbers_read_at: null };
const list = { id: "one", name: "Fixture list", members: 25, account_id: "a", linked: true };
const job = { list_id: "one", kind: "import", status: "done", read: 25, total: 25, at: "2026-01-02 09:00:00", error: null };
const ready = { reading: true, pilot: true, finder: "ready", accounts: [account], lists: [list, { ...list, id: "two", name: "Older list with quite a long name that has to wrap somewhere", members: 0, account_id: null, linked: false }], latest: [job] };
let reply = [200, ready], asked = 0, held = false;
const linkiAnswer = path => { if (!path.startsWith("/leadops/linki/api/panel")) return null; asked++; return held ? [503, {}] : reply; };
const shots = process.env.SCREENSHOTS;

async function check(edition, options) {
  const { context, welcomeUrl } = await browserWith({ total: 1, linkiAnswer, ...options }), page = await context.newPage(), errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.setViewportSize({ width: 384, height: 600 });
  const url = options.url ?? welcomeUrl?.replace("welcome", "popup") ?? options.popup;
  const open = async (answer = [200, ready]) => { reply = answer; held = false; await page.goto(url); };
  const state = text => page.locator("#state", { hasText: text }).waitFor();
  const shot = async name => { if (shots) await page.screenshot({ path: join(shots, `panel-${edition}-${name}.png`) }); };
  const row = name => page.getByRole("button", { name: new RegExp(`^${name}`) });
  try {
    await open(); await state("Connected"); await shot("ready");
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 384, "no sideways scrolling");
    await page.getByText("Import complete, 25 of 25 read").waitFor();
    for (const name of ["Import people", "Find work emails"]) assert.equal(await row(name).getAttribute("aria-disabled"), null, name);
    for (const name of ["Sync relationships", "Update account numbers"]) assert.equal(await row(name).getAttribute("aria-disabled"), edition === "full" ? null : "true", name);
    if (edition === "companion") { assert.equal(await page.getByText("This edition does not read LinkedIn.").count(), 2); await page.getByText("From a CSV file").waitFor(); assert.ok(await page.locator("#privacy").isHidden()); }

    // The keyboard reaches everything in order, with a visible ring. A step that is off can be reached, says why, and does nothing.
    await page.getByLabel("List").selectOption("two");
    assert.equal(await page.evaluate(() => document.activeElement.id), "list", "the focus stays on the list");
    await row("Find work emails").getByText("This list is empty.").waitFor(); await page.getByText("Nothing has run for this list yet.").waitFor(); await shot("empty-list");
    await page.keyboard.press("Tab"); await page.keyboard.press("Tab"); await page.keyboard.press("Tab");
    assert.equal(await page.evaluate(() => document.activeElement.innerText.split("\n")[0]), "Find work emails");
    assert.notEqual(await page.evaluate(() => getComputedStyle(document.activeElement).outlineStyle), "none");
    const before = context.pages().length; await page.keyboard.press("Enter"); await page.waitForTimeout(200); assert.equal(context.pages().length, before);

    // Text and controls against their own background, 4.5 to 1 or better.
    const faint = await page.evaluate(() => {
      const rgb = colour => colour.match(/[\d.]+/g).map(Number), light = ([r, g, b]) => [r, g, b].map(v => (v /= 255) <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4).reduce((sum, v, i) => sum + v * [.2126, .7152, .0722][i], 0);
      return [...document.querySelectorAll("body *")].filter(e => e.offsetParent && [...e.childNodes].some(n => n.nodeType === 3 && n.data.trim())).flatMap(e => {
        let under = e; while (under && rgb(getComputedStyle(under).backgroundColor)[3] === 0) under = under.parentElement;
        const [a, b] = [light(rgb(getComputedStyle(e).color)), light(rgb(getComputedStyle(under ?? document.body).backgroundColor))].sort((x, y) => y - x), size = parseFloat(getComputedStyle(e).fontSize);
        return (a + .05) / (b + .05) < 4.5 || size < 12 ? [`${e.tagName} ${e.textContent.slice(0, 40)}`] : [];
      });
    });
    assert.deepEqual(faint, []);

    await open([200, { ...ready, latest: [{ ...job, status: "running", read: 50, total: 100 }] }]); await state("Reading");
    await page.getByText("Import running, 50 of 100 read").waitFor(); assert.equal(await page.getByRole("progressbar").getAttribute("value"), "50"); await shot("running");
    if (edition === "full") assert.equal(await page.getByText("Another read is running. Wait for it, or pause it in its tab.").count(), 3);
    await open([200, { ...ready, latest: [{ ...job, status: "paused", read: 50, total: 100, error: "The Linki page was closed." }] }]);
    await page.getByRole("button", { name: "Open the list to continue" }).waitFor(); await page.getByText("The Linki page was closed.").waitFor();
    await open([200, { ...ready, finder: "unreachable", accounts: [{ ...account, profile: null }] }]); await page.getByText("The email finder does not answer right now.").waitFor(); await page.getByText("Its LinkedIn profile is not confirmed yet.").waitFor();
    await open([200, { ...ready, accounts: [] }]); await page.getByText("No LinkedIn account").waitFor();
    await open([200, { ...ready, lists: [], latest: [] }]); await page.getByRole("button", { name: "Make a list" }).waitFor(); await state("Connected");
    // A name is text, never markup.
    await open([200, { ...ready, accounts: [{ ...account, name: "<img src=x onerror=alert(1)>" }] }]); await page.getByText("<img src=x onerror=alert(1)>").waitFor();
    for (const status of [401, 403]) { await open([status, { error: "no" }]); await state("Signed out"); await page.getByRole("button", { name: "Sign in" }).waitFor(); }
    await shot("signed-out");
    reply = [200, ready]; held = true; await page.goto(url); await state("Not reachable"); held = false; await page.getByRole("button", { name: "Try again" }).click(); await state("Connected");

    // A step opens in its own tab; Linki itself goes back to the tab that is open.
    const [step] = await Promise.all([context.waitForEvent("page"), row("Import people").click()]); await step.waitForURL("**/leadops/linki/lists/one?do=import");
    if (edition === "full") {
      const off = await context.newPage(); await off.goto(welcomeUrl); await off.getByRole("button", { name: "Turn off" }).click();
      const again = page.isClosed() ? off : page; asked = 0; await again.goto(url); await again.getByRole("button", { name: "Read and decide" }).waitFor(); assert.equal(asked, 0, "Linki is not asked before the person agreed");
    }
    assert.deepEqual(errors, []);
    console.log(`ok ${edition}`);
  } finally { await context.close(); }
}

await check("full", {});
// The companion as it is packed: its own manifest with the shared panel. Chrome derives the ID of an unpacked extension from its folder.
const folder = realpathSync(mkdtempSync(join(tmpdir(), "linki-companion-")));
try {
  for (const name of ["popup.html", "popup.js", "icons"]) cpSync(join(source("extension"), name), join(folder, name), { recursive: true });
  cpSync(join(source("extension-companion"), "manifest.json"), join(folder, "manifest.json"));
  const id = [...createHash("sha256").update(folder).digest("hex").slice(0, 32)].map(c => String.fromCharCode(97 + parseInt(c, 16))).join("");
  await check("companion", { extension: folder, worker: false, url: `chrome-extension://${id}/popup.html` });
} finally { rmSync(folder, { recursive: true, force: true }); }
console.log("PASS panel: ready, empty, running, paused, signed out, no answer, keyboard, contrast, both editions");
