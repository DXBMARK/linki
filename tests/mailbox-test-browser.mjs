// The Test button of a mailbox in the built application: whatever the server answers, only an explicit success reads as one,
// both halves stay on the page, and the button comes back. Nothing listens at the mail addresses used here.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import Database from "better-sqlite3";
import bcrypt from "bcryptjs";
import { chromium } from "playwright";

const tmp = await mkdtemp(join(tmpdir(), "linki-mailbox-")), dbPath = join(tmp, "app.db"), port = 3977, base = `http://127.0.0.1:${port}/leadops/linki`;
const email = "operator@example.invalid", password = randomBytes(24).toString("hex");
let app, browser, log = "";
try {
  const seed = new Database(dbPath);
  seed.exec("CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL, created_at TEXT DEFAULT (datetime('now')))");
  seed.prepare("INSERT INTO users(id,email,password_hash) VALUES(?,?,?)").run(randomUUID(), email, bcrypt.hashSync(password, 10));
  seed.close();
  app = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "--hostname", "127.0.0.1", "--port", String(port)], {
    env: { PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: "production", LINKI_BASE_PATH: "/leadops/linki", LINKI_DEPLOYMENT_PROFILE: "normal", LINKI_SENDING: "enabled",
      LINKI_DB_PATH: dbPath, NEXTAUTH_URL: base + "/api/auth", NEXTAUTH_SECRET: randomBytes(32).toString("hex"), NEXT_TELEMETRY_DISABLED: "1", APP_VERSION: "dev" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  for (const stream of [app.stdout, app.stderr]) stream.on("data", data => { log = (log + data).slice(-3500); });
  let ready = false;
  for (let i = 0; i < 60 && !ready && app.exitCode === null; i++) { ready = await fetch(`${base}/api/auth/csrf`, { signal: AbortSignal.timeout(800) }).then(r => r.ok, () => false); if (!ready) await wait(300); }
  assert.ok(ready, "built app reached auth endpoint");
  browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } : {});
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, reducedMotion: "reduce" }), errors = [];
  page.setDefaultTimeout(10_000);
  page.on("pageerror", error => errors.push(error.message));
  await page.route(url => url.hostname !== "127.0.0.1", route => route.abort());
  await page.goto(base + "/login"); await page.getByPlaceholder("you@example.com", { exact: true }).fill(email); await page.getByPlaceholder("Your password", { exact: true }).fill(password);
  await Promise.all([page.waitForURL(url => !url.pathname.endsWith("/login")), page.locator("button[type=submit]").click()]);
  const db = new Database(dbPath);
  for (const tour of ["dashboard", "settings", "workflows"]) db.prepare("INSERT OR REPLACE INTO app_settings (key, value) VALUES (?, '1')").run(`tour_seen_${tour}`);
  for (const [id, name] of [["one", "First mailbox"], ["two", "Second mailbox"]])
    db.prepare("INSERT INTO email_accounts (id, name, from_email, smtp_host, smtp_port, imap_host, imap_port, username, imap_username, password) VALUES (?, ?, ?, '127.0.0.1', 1, '127.0.0.1', 1, 'u', 'inbox-user', 'p')").run(id, name, `${id}@fixture.example`);
  // A first-visit tour that is closed at once stays closed.
  const tour = page.locator(".driver-popover"), seen = () => db.prepare("SELECT 1 FROM app_settings WHERE key = 'tour_seen_settings'").get();
  db.prepare("DELETE FROM app_settings WHERE key = 'tour_seen_settings'").run(); await page.goto(base + "/settings?tab=email");
  await page.evaluate(() => new Promise(done => { const look = () => { const x = document.querySelector(".driver-popover-close-btn"); if (x) { x.click(); done(); } else requestAnimationFrame(look); }; look(); }));
  for (let i = 0; i < 40 && !seen(); i++) await wait(50); assert.ok(seen(), "a tour closed at once is remembered"); assert.equal(await tour.count(), 0);
  await page.reload(); await page.getByText("Not tested", { exact: true }).nth(1).waitFor(); await wait(1200); assert.equal(await tour.count(), 0, "the tour does not come back");
  console.log("ok a closed tour stays closed");
  const box = name => { const result = page.getByRole("status", { name: `Connection test for ${name}` }), row = page.locator("div.rounded-xl", { has: result }).last(); return { result, row, press: row.locator("button[data-pilot-off=sending]") }; };
  const first = box("First mailbox"), second = box("Second mailbox");
  await page.getByText("Not tested", { exact: true }).nth(1).waitFor();
  const answers = "**/api/email-accounts/*/test"; let claimed = 0;
  /** The button is free again. */
  const free = async ({ press }) => { for (let i = 0; i < 40 && !await press.isEnabled(); i++) await wait(50); assert.ok(await press.isEnabled(), "the button comes back"); assert.equal(await press.locator(".loading").count(), 0); };
  /** One press, answered as given. */
  const tried = async (answer, expected) => {
    await page.route(answers, answer); await first.press.click(); await first.result.getByText(expected).first().waitFor(); await free(first); await page.unroute(answers);
    claimed += await page.getByText(/SMTP verified|IMAP verified/).count(); return first.result.innerText();
  };
  const json = (body, status = 200) => route => route.fulfill({ status, json: body });

  // Answers without a result, a broken line and an expired session.
  for (const [answer, words] of [[json({ error: "This mailbox could not be found." }, 404), /This mailbox could not be found\./], [json({}), /The test gave no result/], [json({ ok: true }), /The test gave no result/],
    [route => route.fulfill({ status: 502, contentType: "text/html", body: "<h1>Bad gateway</h1>" }), /usable answer \(502\)/], [route => route.abort(), /could not be reached/],
    [json({ error: "Not authenticated" }, 401), /session has expired/], [route => route.fulfill({ contentType: "text/html", body: "<form>Sign in</form>" }), /session has expired/]]) {
    const text = await tried(answer, words); assert.match(text, /^Not tested\./); assert.doesNotMatch(text, /Connected/); assert.equal(await first.row.getByText("Verified", { exact: true }).count(), 0);
  }
  console.log("ok nothing but a result is a result");

  // Each half keeps its own words, on the page and never in a passing notification.
  let text = await tried(json({ ok: false, smtp: { ok: true }, imap: { ok: false, error: "Invalid credentials" } }, 400), /Invalid credentials/);
  assert.match(text, /Sending \(SMTP\)\s+Connected to 127\.0\.0\.1 on port 1/); assert.match(text, /Receiving \(IMAP\)\s+Failed\. Invalid credentials/);
  text = await tried(json({ ok: true, smtp: { ok: true }, imap: null }), /Not set up/); assert.match(text, /Connected/);
  assert.equal(claimed, 0); assert.equal(await page.locator("[data-sonner-toast]").count(), 0, "no notification covers the page");
  console.log("ok both halves are shown apart");

  // Two tests at once: the first to finish does not free the other's button.
  let finish; const held = new Promise(done => { finish = done; });
  await page.route(answers, async route => { if (route.request().url().includes("/one/")) await held; await route.fulfill({ json: { ok: true, smtp: { ok: true }, imap: { ok: true } } }); });
  await first.press.click(); await second.press.click(); await second.result.getByText("Receiving (IMAP)").waitFor(); await free(second);
  await first.result.getByText(/Signing in to the mail servers/).waitFor(); assert.ok(await first.press.isDisabled()); finish(); await first.result.getByText("Receiving (IMAP)").waitFor(); await free(first); await page.unroute(answers);

  // The real answer of the server: refused, kept, and still there after a reload. A mark from earlier is lost.
  const failures = async () => (await first.result.innerText()).match(/Failed\./g)?.length;
  db.prepare("UPDATE email_accounts SET is_verified = 1 WHERE id = 'one'").run(); await page.reload(); await first.row.getByText("Verified", { exact: true }).waitFor();
  await first.press.click(); await first.row.getByText("Test failed", { exact: true }).waitFor(); assert.equal(await failures(), 2);
  await page.reload(); await first.row.getByText("Test failed", { exact: true }).waitFor(); assert.equal(await failures(), 2, "the result outlives the page");
  console.log("ok the server's answer is kept");

  // A new or copied mailbox has no password to keep: the form asks for one and says what an empty field means.
  const form = page.locator(".modal-open form"), lock = form.getByRole("button", { name: /^(Lock|Unlock to edit)$/ });
  const asks = async () => { assert.equal(await lock.count(), 0); assert.equal(await form.getByText(/password kept|blank = keep/).count(), 0); assert.equal(await form.getByPlaceholder(/unchanged/).count(), 0); await form.getByText("IMAP password (blank = same as SMTP)").waitFor(); };
  await page.getByRole("button", { name: "Add Account" }).click(); await asks(); await form.getByRole("button", { name: "Cancel" }).click();
  await second.row.getByRole("button", { name: "Duplicate" }).click(); await asks();
  await page.getByPlaceholder("you@gmail.com").first().fill("copy@fixture.example"); await form.locator("button[type=submit]").click();
  assert.ok(await form.getByPlaceholder("xxxx xxxx xxxx xxxx").evaluate(node => node.validity.valueMissing), "the copy asks for its password");
  await form.getByPlaceholder("xxxx xxxx xxxx xxxx").fill("another");
  // While it saves, the buttons keep their places: a second click must not land on Cancel.
  const save = form.locator("button[type=submit]"), cancel = form.getByRole("button", { name: "Cancel" }), places = async () => [await save.boundingBox(), await cancel.boundingBox()].map(({ x, width }) => [x, width]);
  let go; const pause = new Promise(done => { go = done; }), create = url => url.pathname.endsWith("/api/email-accounts");
  await page.route(create, async route => { if (route.request().method() === "POST") await pause; await route.continue(); });
  await save.scrollIntoViewIfNeeded(); const before = await places(); await save.click(); await save.locator(".loading").waitFor(); assert.ok(await save.isDisabled()); assert.deepEqual(await places(), before);
  go(); await page.getByText("Account added").waitFor(); await page.unroute(create);
  assert.deepEqual(db.prepare("SELECT imap_username, imap_password FROM email_accounts WHERE from_email = 'copy@fixture.example'").get(), { imap_username: "inbox-user", imap_password: null });
  await second.row.getByRole("button", { name: "Edit" }).click(); assert.equal(await lock.count(), 2); assert.equal(await form.getByText(/password kept/).count(), 2); await form.getByRole("button", { name: "Cancel" }).click();
  console.log("ok a copy asks for its password");

  // Saving another setting right after the page opened keeps the separate sign-in name for receiving.
  await first.row.getByRole("button", { name: "Edit" }).click(); await page.getByPlaceholder("My Gmail").fill("Renamed mailbox"); await page.locator(".modal-open button[type=submit]").click(); await page.getByText("Account updated").waitFor();
  assert.deepEqual(db.prepare("SELECT name, imap_username FROM email_accounts WHERE id = 'one'").get(), { name: "Renamed mailbox", imap_username: "inbox-user" });

  // The mailbox is gone: its row goes, and the page says why.
  const renamed = box("Renamed mailbox"); await renamed.press.waitFor(); db.prepare("DELETE FROM email_accounts WHERE id = 'one'").run();
  await renamed.press.click(); await page.getByText("This mailbox no longer exists.").waitFor(); assert.equal(await renamed.result.count(), 0);

  // The same rule elsewhere: a campaign that could not be archived is not called archived.
  db.prepare("INSERT INTO workflows (id, name) VALUES ('wf', 'Demo campaign')").run(); await page.goto(base + "/workflows"); await page.getByText("Demo campaign").first().waitFor();
  await page.route("**/api/workflows/wf", route => route.request().method() === "PATCH" ? route.abort() : route.continue());
  const archive = page.locator("button[title='Archive']").first(); await archive.click();
  await page.getByText(/could not be reached/).waitFor(); assert.equal(await page.getByText("Campaign archived").count(), 0);
  // Several notifications lie one above the other, never on top of each other.
  await archive.click(); await page.locator("[data-sonner-toast]").nth(1).waitFor(); await wait(600);
  const boxes = await page.locator("[data-sonner-toast]").evaluateAll(all => all.map(node => node.getBoundingClientRect()).map(({ top, bottom }) => [top, bottom]).sort((a, b) => a[0] - b[0]));
  assert.equal(boxes.length, 2); assert.ok(boxes[0][1] <= boxes[1][0], `notifications overlap: ${JSON.stringify(boxes)}`);
  await page.unroute("**/api/workflows/wf");

  // Closing the preview of an email leads back to that email, with everything still in it.
  db.prepare("INSERT INTO lists (id, name) VALUES ('list', 'Demo list')").run(); db.prepare("INSERT INTO targets (id, linkedin_url, full_name, first_name, email) VALUES ('ada', 'https://www.linkedin.com/in/demo-ada', 'Ada Demo', 'Ada', 'ada@fixture.example')").run(); db.prepare("INSERT INTO list_targets (list_id, target_id) VALUES ('list', 'ada')").run();
  const button = name => page.getByRole("button", { name, exact: true }), next = button("Next →");
  await page.goto(base + "/workflows"); await button("New Campaign").click(); await page.locator("form input").first().fill("Preview campaign"); await button("Create").click();
  await page.getByText("Demo list").last().click(); await next.click(); await next.click(); await button("Cold Email").click(); if (!await page.getByText("Wait before this step").count()) await page.locator(".cursor-pointer.group").last().click();
  await page.getByPlaceholder(/quick question/).fill("A question"); await page.locator("textarea").first().fill("Hello {{first_name}}, one question."); await button("Preview").click(); await page.getByText("Hello Alex, one question.").waitFor();
  await button("Close").last().click(); await page.getByPlaceholder(/quick question/).waitFor(); assert.equal(await page.locator("textarea").first().inputValue(), "Hello {{first_name}}, one question.");
  console.log("ok a closed preview leads back to its email");

  // A passing message never lies over the button that goes on.
  await button("Done").click(); await button("Save draft").last().click(); await button("Open draft").click(); await next.waitFor(); assert.ok(await page.locator("[data-sonner-toast]").count(), "the message is still there");
  assert.ok(await next.evaluate(node => { const { x, y, width, height } = node.getBoundingClientRect(); return [.1, .5, .9].every(at => node.contains(document.elementFromPoint(x + width * at, y + height / 2))); }), "a message covers Next");
  console.log("ok messages leave the buttons free");

  // Email Health shows the moment in the reader's own time zone, and today's emails are counted on the Dashboard.
  db.prepare("INSERT INTO runs (id, workflow_id, list_id, status) VALUES ('run', 'wf', 'list', 'completed')").run(); db.prepare("INSERT INTO run_profiles (id, run_id, target_id, email_account_id) VALUES ('rp', 'run', 'ada', 'two')").run();
  const log1 = db.prepare("INSERT INTO logs (id, run_id, target_id, level, message, created_at) VALUES (?, 'run', 'ada', 'info', ?, datetime('now'))"); log1.run("l1", "Email sent to Ada Demo"); log1.run("l2", "Daily limit reached — rescheduled to 2027-01-04T09:15:00.000Z");
  const { created_at } = db.prepare("SELECT created_at FROM logs WHERE id = 'l1'").get(), shown = at => page.evaluate(at => new Date(at).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }), at);
  await page.goto(base + "/email-health"); await page.getByText(await shown(created_at.replace(" ", "T") + "Z"), { exact: true }).first().waitFor(); await page.getByText(`Daily limit reached. Planned again for ${await shown("2027-01-04T09:15:00.000Z")}`).waitFor();
  await page.goto(base + "/"); await page.getByText("1 email", { exact: true }).first().waitFor(); // today, and once more in the chart
  console.log("ok emails of today, at the right time");
  assert.deepEqual(errors, []); db.close();
  console.log("PASS mailbox test: no result, broken answers, expired session, both halves, two at once, kept, copied, steady buttons, renamed, gone, archive, notifications, preview, free buttons, times");
} catch (error) { console.error(log); throw error; }
finally { await browser?.close(); if (app && app.exitCode === null) { app.kill("SIGTERM"); await Promise.race([new Promise(done => app.once("exit", done)), wait(5_000)]); } await rm(tmp, { recursive: true, force: true }); }
