// Every page of the built application, at phone, tablet and desktop width. MODE=production checks the full application,
// otherwise the client pilot:
// readable text, named controls, a visible focus ring, no sideways scrolling and no dark page left.
// SCREENSHOTS=<folder> keeps a picture of each. All people and companies here are invented.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import Database from "better-sqlite3";
import bcrypt from "bcryptjs";
import { chromium } from "playwright";

const shots = process.env.SCREENSHOTS, pilot = process.env.MODE !== "production";
if (shots) mkdirSync(shots, { recursive: true });
const tmp = await mkdtemp(join(tmpdir(), "linki-light-")), dbPath = join(tmp, "app.db");
const port = pilot ? 3973 : 3974, base = `http://127.0.0.1:${port}/leadops/linki`, email = "operator@example.invalid";
const password = randomBytes(24).toString("hex"), secret = randomBytes(32).toString("hex");
let app, browser, log = "";
const problems = [];
try {
  const seed = new Database(dbPath);
  seed.exec("CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL, created_at TEXT DEFAULT (datetime('now')))");
  seed.prepare("INSERT INTO users(id,email,password_hash) VALUES(?,?,?)").run(randomUUID(), email, bcrypt.hashSync(password, 10));
  seed.close();
  app = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "--hostname", "127.0.0.1", "--port", String(port)], {
    env: { PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: "production", LINKI_BASE_PATH: "/leadops/linki", LINKI_DEPLOYMENT_PROFILE: "normal", LINKI_LINKEDIN_AUTOMATION: "enabled", ...(pilot ? { LINKI_PILOT: "enabled" } : { LINKI_SENDING: "enabled", LINKI_PROVIDERS: "enabled", LINKI_ENRICH_EVERYONE: "enabled" }),
      LINKI_DB_PATH: dbPath, NEXTAUTH_URL: base + "/api/auth", NEXTAUTH_SECRET: secret, NEXT_TELEMETRY_DISABLED: "1", APP_VERSION: "dev" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  for (const stream of [app.stdout, app.stderr]) stream.on("data", data => { log = (log + data).slice(-3500); });
  let ready = false;
  for (let i = 0; i < 60 && !ready && app.exitCode === null; i++) {
    ready = await fetch(`${base}/api/auth/csrf`, { signal: AbortSignal.timeout(800) }).then(r => r.ok, () => false);
    if (!ready) await wait(300);
  }
  assert.ok(ready, "built app reached auth endpoint");
  browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } : {});
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce", colorScheme: "dark" });
  // Every request a page makes by itself has to be answered, and written so that a strict proxy lets it through.
  page.on("response", answer => { const url = answer.url(); if (url.includes("/api/") && (answer.status() >= 400 && answer.status() !== 401 || url.endsWith("?"))) problems.push(`request ${answer.status()} ${url.replace(base, "")}`); });
  page.on("pageerror", error => problems.push(`page error: ${error.message}`));

  // Nothing outside this computer is asked, so a slow font or update server cannot hold the test up.
  await page.route(url => url.hostname !== "127.0.0.1", route => route.abort());
  /** The page has loaded and is no longer showing that it is loading. */
  const settled = async () => {
    await page.waitForLoadState("load");
    await page.waitForFunction(() => document.querySelector("main, form") && !document.querySelector("main .loading"), null, { timeout: 5_000 }).catch(() => {});
    await wait(150);
  };

  /** Reads the page as it is painted: text contrast, unnamed controls, sideways scrolling, canvas colour. */
  const inspect = () => page.evaluate(() => {
    const canvas = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d", { willReadFrequently: true });
    const parsed = new Map();
    const rgba = css => {
      if (!parsed.has(css)) { canvas.clearRect(0, 0, 1, 1); canvas.fillStyle = css; canvas.fillRect(0, 0, 1, 1); const [r, g, b, a] = canvas.getImageData(0, 0, 1, 1).data; parsed.set(css, [r, g, b, a / 255]); }
      return parsed.get(css);
    };
    const over = ([r, g, b, a], under) => [r, g, b].map((c, i) => c * a + under[i] * (1 - a));
    const light = c => c.map(v => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
    const chain = node => { const all = []; for (let n = node; n; n = n.parentElement) all.unshift(n); return all; };
    const visible = node => node.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && !node.closest("[inert], nextjs-portal");
    const text = [], names = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode.parentElement, words = walker.currentNode.textContent.trim();
      if (!words || !visible(node) || node.closest("script, style, option, :disabled, [aria-disabled=true], svg")) continue;
      const box = node.getBoundingClientRect();
      if (box.width < 2 || box.height < 2) continue;
      let under = [255, 255, 255], alpha = 1, image = false;
      for (const parent of chain(node)) { const style = getComputedStyle(parent); if (style.backgroundImage !== "none") image = true; under = over(rgba(style.backgroundColor), under); alpha *= Number(style.opacity); }
      if (image) continue;
      const style = getComputedStyle(node), colour = rgba(style.color);
      const [a, b] = [light(over([colour[0], colour[1], colour[2], colour[3] * alpha], under)), light(under)].sort((x, y) => y - x);
      const ratio = (a + 0.05) / (b + 0.05), size = parseFloat(style.fontSize), large = size >= 24 || (size >= 18.66 && Number(style.fontWeight) >= 700);
      if (ratio < (large ? 3 : 4.5) - 0.02) text.push(`${ratio.toFixed(2)} "${words.slice(0, 40)}" ${style.color} ${node.className?.toString().slice(0, 90)}`);
    }
    for (const node of document.querySelectorAll("button, a[href], input:not([type=hidden]), select, textarea")) {
      if (!visible(node)) continue;
      const label = node.getAttribute("aria-label") || node.title || node.innerText?.trim() || node.placeholder || node.labels?.[0]?.innerText || node.closest("label")?.innerText || node.querySelector("img[alt]:not([alt=''])");
      if (!label) names.push(node.outerHTML.slice(0, 160));
    }
    // Text cut by the edge of its card, without the three dots that say so.
    const cut = new Set(), again = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT), range = document.createRange();
    while (again.nextNode()) {
      const node = again.currentNode.parentElement;
      if (!again.currentNode.textContent.trim() || !visible(node) || node.closest("script, style, option, svg")) continue;
      range.selectNodeContents(again.currentNode);
      const right = range.getBoundingClientRect().right;
      let edge = innerWidth;
      for (let up = node; up && up !== document.body; up = up.parentElement) {
        const style = getComputedStyle(up);
        if (style.textOverflow === "ellipsis" || /auto|scroll/.test(style.overflowX) || style.webkitLineClamp !== "none") { edge = Infinity; break; }
        if (/hidden|clip/.test(style.overflowX)) { edge = Math.min(edge, up.getBoundingClientRect().right); break; }
      }
      if (right > edge + 1) cut.add(again.currentNode.textContent.trim().slice(0, 40));
    }
    const main = document.querySelector("main") ?? document.body, wide = [];
    if (main.scrollWidth > main.clientWidth + 1 || document.documentElement.scrollWidth > innerWidth + 1) {
      for (const node of main.querySelectorAll("*")) if (node.getBoundingClientRect().right > innerWidth + 1 && !node.closest(".overflow-x-auto, .overflow-auto")) { wide.push(node.outerHTML.slice(0, 120)); break; }
      wide.push(`${main.scrollWidth} in ${main.clientWidth}`);
    }
    return { text: [...new Set(text)], names: [...new Set(names)], cut: [...cut], wide, canvas: rgba(getComputedStyle(document.body).backgroundColor).slice(0, 3).join() };
  });
  const check = async name => {
    const found = await inspect(), width = page.viewportSize().width;
    if (shots) await page.screenshot({ path: join(shots, `${name}-${width}.png`) });
    for (const line of found.text) problems.push(`${name} ${width}: contrast ${line}`);
    for (const line of found.names) problems.push(`${name} ${width}: no name ${line}`);
    for (const line of found.cut) problems.push(`${name} ${width}: cut off "${line}"`);
    if (found.wide.length) problems.push(`${name} ${width}: scrolls sideways ${found.wide.join(" ")}`);
    if (found.canvas !== "248,250,252") problems.push(`${name} ${width}: page colour ${found.canvas}`);
  };
  const widths = async (name, before = async () => {}) => {
    for (const [width, height] of [[1440, 900], [768, 1024], [390, 844]]) { await page.setViewportSize({ width, height }); await before(); await wait(120); await check(name); }
    await page.setViewportSize({ width: 1440, height: 900 });
  };

  await page.goto(base + "/login"); await widths("login");
  await page.getByPlaceholder("you@example.com", { exact: true }).fill(email);
  await page.getByPlaceholder("Your password", { exact: true }).fill(password);
  await Promise.all([page.waitForURL(url => !url.pathname.endsWith("/login")), page.locator("button[type=submit]").click()]);
  await settled();

  const db = new Database(dbPath);
  db.transaction(() => {
    const run = (sql, ...values) => db.prepare(sql).run(...values);
    run("INSERT INTO accounts (id, name, email, li_profile, li_connections, li_pending, li_profile_views, li_views_period, li_stats_source, li_stats_synced_at) VALUES ('acc', 'Demo account', 'owner@example.invalid', 'demo-owner', 2315, 8, 197, 'Past 90 days', 'browser', datetime('now'))");
    run("INSERT INTO lists (id, name, description, sales_nav_url, account_id) VALUES ('list', 'UK investors (demo)', 'Invented people for this check', 'https://www.linkedin.com/sales/lists/people/7000000000000000001', 'acc'), ('other', 'Empty list', NULL, NULL, NULL)");
    run("INSERT INTO companies (id, name, domain) VALUES ('co', 'Fixture Estates Ltd', 'fixture.example')");
    for (let n = 1; n <= 40; n++) {
      run("INSERT INTO targets (id, linkedin_url, sales_nav_url, full_name, title, company, location, degree, email, email_status, connection_requested_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        `t${n}`, `https://www.linkedin.com/in/demo-${n}`, `https://www.linkedin.com/sales/lead/ACwDEMO${n},NAME_SEARCH,x`, `Demo Person ${n}`, n % 7 ? "Investment Director" : "Head of International Residential Property Investment and Partnerships", "Fixture Estates Ltd", "London, England", (n % 3) + 1,
        n % 4 ? null : `demo${n}@fixture.example`, n % 4 ? null : ["verified", "unverified", "catchall", "invalid"][n % 16 / 4], n % 5 ? null : "2026-12-01 10:00:00");
      run("INSERT INTO list_targets (list_id, target_id) VALUES ('list', ?)", `t${n}`);
    }
    run("INSERT INTO workflows (id, name) VALUES ('wf', 'Demo campaign')");
    // Nothing listens at this address, so nothing can leave.
    if (!pilot) run("INSERT INTO email_accounts (id, name, from_email, smtp_host, smtp_port, imap_host, imap_port, username, password, is_verified, ramp_up_enabled) VALUES ('mail', 'Demo mailbox', 'sender@fixture.example', '127.0.0.1', 1, '127.0.0.1', 1, 'x', 'x', 1, 0)");
    // The guided tours open by themselves once. One is looked at below, the others have been seen.
    if (!pilot) for (const tour of ["dashboard", "lists", "contacts", "companies", "inbox", "settings"]) run("INSERT INTO app_settings (key, value) VALUES (?, '1')", `tour_seen_${tour}`);
    for (const [i, [status, error]] of [["done", null], ["paused", "The browser stopped before the list was finished. Continue to read the rest."]].entries())
      run("INSERT INTO browser_jobs (id, kind, list_id, account_id, user_id, url, status, next_page, total, error) VALUES (?, ?, 'list', 'acc', 'u', 'https://www.linkedin.com/sales/lists/people/7000000000000000001', ?, 2, 40, ?)", `j${i}`, i ? "sync" : "import", status, error);
  })();
  db.close();

  if (!pilot) {
    await page.goto(base + "/workflows"); await page.getByText("Build a campaign").waitFor();
    for (let i = 0; i < 9 && await page.locator(".driver-popover").count(); i++) { if (/LinkedIn account is always required|scrape/i.test(await page.locator(".driver-popover").innerText())) problems.push("the guided tour describes something that is not so"); await page.locator(".driver-popover-next-btn").click(); await wait(500); }
    assert.equal(await page.locator(".driver-popover").count(), 0, "the guided tour ends");
  }
  for (const [name, path] of [["dashboard", "/"], ["lists", "/lists"], ["list", "/lists/list"], ["contacts", "/contacts"], ["contact", "/contacts/t4"], ["companies", "/companies"], ["company", "/companies/co"], ["campaigns", "/workflows"], ["inbox", "/inbox"],
    ["email-health", "/email-health"], ["setup", "/setup"], ["settings-linkedin", "/settings?tab=linkedin"], ["settings-email", "/settings?tab=email"], ["settings-templates", "/settings?tab=templates"], ["settings-integrations", "/settings?tab=integrations"], ["settings-general", "/settings?tab=general"], ["guides", "/guides"],
    ["dialer", "/dialer"], ["dialer-scripts", "/dialer/scripts"], ["dialer-analytics", "/dialer/analytics"], ["dialer-settings", "/dialer/settings"], ["missing", "/no-such-page"]]) {
    const answer = await page.goto(base + path); await settled();
    if (answer.status() >= 500) problems.push(`${name}: HTTP ${answer.status()}`);
    await widths(name);
    if (!pilot) {
      if (await page.getByText(/pilot/i).filter({ visible: true }).count()) problems.push(`${name}: speaks of a pilot`);
      if (name === "settings-linkedin" && await page.getByRole("button", { name: /session/i }).count()) problems.push(`${name}: offers a LinkedIn session on the server`);
      if (name === "settings-integrations") for (const text of ["Not connected", "1 mailbox ready", "Automatic LinkedIn actions"]) if (await page.getByText(text, { exact: true }).count() !== 1) problems.push(`${name}: does not say "${text}"`);
      // A switch that is off is the number 0. It once stood behind the limit and made it ten times as large.
      if (name === "email-health") { const limit = (await page.getByRole("row").filter({ hasText: "Demo mailbox" }).first().locator("td").last().innerText()).trim(); if (limit !== "50") problems.push(`${name}: the limit reads ${limit}`); }
      if (name === "setup" && !await page.getByText("1 mailbox is ready.").count()) problems.push(`${name}: does not name the mailbox`);
      continue;
    }
    // Settings say in one line that Apollo is off. Nothing there can be opened, and no other page names it.
    if (name === "settings-integrations") { if (await page.getByText("Off in this pilot").count() !== 1 || await page.getByRole("button", { name: "Configure" }).filter({ visible: true }).count()) problems.push(`${name}: offers Apollo in the pilot`); }
    else if (await page.getByText("Apollo").filter({ visible: true }).count()) problems.push(`${name}: shows Apollo in the pilot`);
  }

  // Dialogs, menus and the campaign preview.
  await page.goto(base + "/lists/list"); await settled();
  await page.getByRole("button", { name: "Sync Status" }).click(); await widths("dialog-sync"); await page.getByRole("button", { name: "Cancel" }).click();
  await page.getByRole("button", { name: "Import", exact: true }).click(); await widths("dialog-import");
  await page.getByRole("button", { name: /Sales Navigator/ }).click(); await widths("dialog-import-linkedin"); await page.getByRole("button", { name: "Back", exact: true }).click(); await page.getByRole("button", { name: "Cancel" }).click();
  await page.getByRole("button", { name: "New contact" }).click(); await widths("dialog-contact"); await page.getByRole("button", { name: "Cancel" }).click();
  await page.locator("table input[type=checkbox]").nth(1).check(); await widths("list-selected");
  await page.goto(base + "/lists"); await page.getByRole("button", { name: "New List" }).click(); await widths("dialog-list");
  await page.goto(base + "/workflows/wf"); await settled(); await widths("campaign");
  // The whole campaign draft. In the pilot it ends with a preview that cannot be started.
  const next = () => page.getByRole("button", { name: /^Next/ }).click();
  await page.getByRole("button", { name: /UK investors/ }).click(); await wait(400); await widths("campaign-people"); await next();
  await page.getByRole("button", { name: /Visit/ }).last().click(); await widths("campaign-linkedin");
  await page.getByRole("button", { name: /Message/ }).last().click(); await widths("campaign-message");
  if (await page.getByRole("button", { name: "Close" }).count() > 1) await page.getByRole("button", { name: "Close" }).last().click();
  await next(); await page.getByRole("button", { name: "Cold Email" }).click(); await widths("campaign-email");
  if (await page.getByRole("button", { name: "Close" }).count() > 1) await page.getByRole("button", { name: "Close" }).last().click();
  if (!pilot) {
    // LinkedIn steps cannot run on this server. The wizard says so and goes no further until they are gone.
    await next(); await page.getByText(/Go back and remove the LinkedIn steps/).waitFor(); await widths("campaign-account");
    assert(await page.getByRole("button", { name: /^Next/ }).isDisabled(), "a campaign with LinkedIn steps does not go on");
    const back = () => page.getByRole("button", { name: "← Back" }).click();
    await back(); await back(); await page.getByText(/Leave this page empty/).waitFor();
    for (let i = 0; i < 2; i++) { await page.locator('button[aria-label="Delete"]:visible').first().click(); await wait(150); }
    await next(); await page.getByText("No subject", { exact: true }).click();
    await page.getByPlaceholder("Hi {{first_name}}, quick question").fill("Hello {{first_name}}"); await page.locator("textarea").first().fill("A short note."); await page.getByRole("button", { name: "Done", exact: true }).click();
    await next(); await page.getByRole("heading", { name: "Choose your mailbox" }).waitFor(); await page.getByRole("button", { name: /Demo mailbox/ }).click(); await widths("campaign-mailbox");
    await next(); await page.getByRole("heading", { name: "Ready to launch" }).waitFor(); await widths("campaign-ready");
    await page.getByRole("button", { name: "Launch Campaign" }).click(); await page.getByRole("button", { name: "Pause" }).waitFor(); await widths("campaign-running");
    const kept = new Database(dbPath, { readonly: true });
    assert.deepEqual(kept.prepare("SELECT status, account_id, email_account_id FROM runs").all(), [{ status: "running", account_id: "acc", email_account_id: "mail" }]);
    assert.equal(kept.prepare("SELECT count(*) n FROM run_profile_tracks WHERE track = 'linkedin'").get().n, 0); kept.close();
    await page.getByRole("button", { name: "Pause" }).click(); await page.getByRole("button", { name: "Resume" }).waitFor();
  } else {
  await next(); await widths("campaign-account"); await page.getByRole("button", { name: /Demo account/ }).click(); await next(); await wait(400); await widths("campaign-preview");
  assert(await page.getByRole("heading", { name: "Campaign preview" }).isVisible() && await page.getByRole("heading", { name: "Needed before it can start" }).isVisible() && await page.getByRole("button", { name: "Preview only" }).isDisabled(), "the preview says what is missing and cannot be started");
  }

  // A narrow window shows icons. Its menu names every page, and Escape closes it.
  await page.setViewportSize({ width: 390, height: 844 }); await page.goto(base + "/lists"); await settled();
  const main = page.getByRole("navigation", { name: "Main" });
  assert(!await main.getByText("Campaigns").isVisible()); await page.getByRole("button", { name: "Menu" }).click(); assert(await main.getByText("Campaigns").isVisible()); await check("menu-390");
  await page.keyboard.press("Escape"); assert(!await main.getByText("Campaigns").isVisible());
  await page.setViewportSize({ width: 1440, height: 900 });
  assert(await main.getByText("Campaigns").isVisible(), "names are readable without pointing at anything");
  // Setup without the extension looks again when the person comes back to the tab.
  await page.goto(base + "/setup"); await page.getByText("The extension is not running in this browser.").waitFor();
  await Promise.all([page.waitForEvent("load"), page.evaluate(() => { document.dispatchEvent(new Event("visibilitychange")); })]);
  // Nothing sent yet: the dashboard shows the lists and leaves out a page of zeros.
  { const quiet = new Database(dbPath); quiet.exec("UPDATE targets SET connection_requested_at = NULL"); quiet.close(); }
  await page.goto(base + "/"); await page.getByText("No outreach yet.").waitFor(); assert.equal(await page.getByText("Profiles visited").count(), 0); await widths("dashboard-quiet");

  // The first six stops of the keyboard each show a ring.
  await page.goto(base + "/lists/list"); await settled();
  for (let i = 0; i < 24; i++) {
    await page.keyboard.press("Tab");
    const ring = await page.evaluate(() => { const node = document.activeElement, style = getComputedStyle(node); return node === document.body ? null : { html: node.outerHTML.slice(0, 100), ok: style.outlineStyle !== "none" && parseFloat(style.outlineWidth) >= 2 }; });
    if (ring && !ring.ok) problems.push(`focus ring missing on ${ring.html}`);
  }
  // 200% zoom of a desktop window is the layout of half its width.
  await page.setViewportSize({ width: 720, height: 450 }); await wait(250); await check("list-zoom-200");

  assert.deepEqual([...new Set(problems)], [], `${new Set(problems).size} problems`);
  console.log(`PASS light theme (${pilot ? "pilot" : "production"}): 21 pages and 7 dialogs at 1440, 768 and 390 px`);
} catch (error) {
  if (error.code === "ERR_ASSERTION") { console.error([...new Set(problems)].join("\n")); console.error("FAIL", new Set(problems).size, "problems", error.message.slice(0, 200)); process.exitCode = 1; }
  else { console.error([...new Set(problems)].join("\n")); console.error(log.replaceAll(password, "[redacted]").replaceAll(secret, "[redacted]")); throw error; }
} finally {
  await browser?.close();
  if (app && app.exitCode === null && app.signalCode === null) {
    const exit = new Promise(resolve => app.once("exit", resolve)); app.kill("SIGTERM");
    await Promise.race([exit, wait(3000)]);
    if (app.exitCode === null && app.signalCode === null) app.kill("SIGKILL");
  }
  await rm(tmp, { recursive: true, force: true });
}
