// The conversation window with the letters that used to break it: links and addresses without a space, forwarded letters, quoted
// answers, letters that were HTML, and letters that are not part of the campaign. On a desk and on a phone.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import Database from "better-sqlite3";
import bcrypt from "bcryptjs";
import { simpleParser } from "mailparser";
import { chromium } from "playwright";

const tmp = mkdtempSync(join(tmpdir(), "linki-inbox-")), dbPath = join(tmp, "app.db"), port = 3977, base = `http://127.0.0.1:${port}/leadops/linki`;
const email = "operator@example.invalid", password = randomBytes(24).toString("hex");
const long = "https://links.example.invalid/open?" + Array.from({ length: 40 }, (_, i) => `part${i}=${"x".repeat(20)}`).join("&"), theirs = `a-very-long-mailbox-name-that-never-ends-${"y".repeat(60)}@${"sub.".repeat(12)}example.invalid`;
const html = (await simpleParser(`From: a@example.invalid\r\nSubject: x\r\nContent-Type: text/html\r\n\r\n<table width="1400"><tr><td><h1>Welcome</h1><a href="${long}">${long}</a></td></tr></table><script>window.taken = true</script>`)).text;
const letter = (part, from, date, text, subject = "Hello Ada") => ({ uid: 1, from, to: "info@example.invalid", subject, date, text, html: null, messageId: `<${date}@example.invalid>`, part });
const messages = [
  letter("history", theirs, "2026-11-27T08:00:00.000Z", `---------- Forwarded message ---------\nFrom: Jobs <jobs@example.invalid>\nSubject: ${"Long".repeat(60)}\n\nSee ${long}`, `Fwd: ${"Unbroken".repeat(30)}`),
  letter("conversation", "info@example.invalid", "2026-12-26T09:00:00.000Z", `Hello Ada,\n\nPlease look at ${long}`),
  letter("conversation", theirs, "2026-12-26T10:00:00.000Z", `Yes please.\n\nOn Sat, 26 Dec 2026 at 09:00, Info <info@example.invalid> wrote:\n> Hello Ada,\n> Please look at ${long}`),
  letter("conversation", theirs, "2026-12-26T11:00:00.000Z", html),
];
let app, browser, log = "";
try {
  const seed = new Database(dbPath);
  seed.exec("CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL, created_at TEXT DEFAULT (datetime('now')))");
  seed.prepare("INSERT INTO users(id,email,password_hash) VALUES(?,?,?)").run(randomUUID(), email, bcrypt.hashSync(password, 10)); seed.close();
  app = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "--hostname", "127.0.0.1", "--port", String(port)], {
    env: { PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: "production", LINKI_BASE_PATH: "/leadops/linki", LINKI_DEPLOYMENT_PROFILE: "normal", LINKI_SENDING: "enabled", LINKI_DB_PATH: dbPath, NEXTAUTH_URL: base + "/api/auth", NEXTAUTH_SECRET: randomBytes(32).toString("hex"), NEXT_TELEMETRY_DISABLED: "1", APP_VERSION: "dev", APP_REVISION: "b".repeat(40) }, stdio: ["ignore", "pipe", "pipe"] });
  for (const stream of [app.stdout, app.stderr]) stream.on("data", data => { log = (log + data).slice(-3500); });
  let ready = false;
  for (let i = 0; i < 60 && !ready && app.exitCode === null; i++) { ready = await fetch(`${base}/api/auth/csrf`, { signal: AbortSignal.timeout(800) }).then(r => r.ok, () => false); if (!ready) await wait(300); }
  assert.ok(ready, "built app reached auth endpoint");
  browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } : {});
  const page = await browser.newPage();
  await page.goto(base + "/login");
  await page.getByPlaceholder("you@example.com", { exact: true }).fill(email);
  await page.getByPlaceholder("Your password", { exact: true }).fill(password);
  await Promise.all([page.waitForURL(url => !url.pathname.endsWith("/login")), page.locator("button[type=submit]").click()]);
  // The guided tour of the inbox opens by itself once. It has its own test.
  const db = new Database(dbPath); db.prepare("INSERT OR REPLACE INTO app_settings (key, value) VALUES (?, '1')").run(`tour_seen_inbox`); db.close();
  let sent = null;
  await page.route(/\/api\/inbox(\?|$)/, route => route.fulfill({ json: { replies: [{ id: "ada", full_name: "Ada Demo", email: theirs, company: null, linkedin_url: null, channel: "email", replied_at: "2026-12-26T10:00:00.000Z", workflow_id: "wf", workflow_name: "First letters", email_account_id: "mail", email_account_name: null, email_account_from: "info@example.invalid", reply_id: null }] } }));
  await page.route("**/api/inbox/thread?*", route => route.fulfill({ json: { messages } }));
  await page.route("**/api/inbox/reply", route => { sent = route.request().postDataJSON(); return route.fulfill({ json: { ok: true } }); });
  for (const [size, width, height] of [["desktop", 1280, 900], ["mobile", 390, 844]]) {
    await page.setViewportSize({ width, height }); await page.goto(base + "/inbox"); await page.getByText("Ada Demo").click();
    const box = page.locator("[data-conversation]"); await box.getByText("Yes please.").waitFor();
    assert.equal(await box.locator("> article").count(), 3, "the campaign's own letters stand by themselves");
    const others = box.locator("> details"); await others.getByText("1 other letter with this contact, not part of this campaign").waitFor();
    assert.equal(await others.evaluate(d => d.open), false, "an older letter stays folded"); await others.locator("> summary").click(); await others.getByText("Forwarded message").waitFor();
    assert.equal(await box.getByText("> Hello Ada,").isVisible(), false); await box.getByText("Show quoted text").click(); assert.ok(await box.getByText("> Hello Ada,").isVisible());
    const over = await box.evaluate(el => {
      const edge = el.getBoundingClientRect(), wide = [];
      for (const node of el.querySelectorAll("*")) { const at = node.getBoundingClientRect(); if (at.width && (at.right > edge.right + 1 || node.scrollWidth > node.clientWidth + 1 && getComputedStyle(node).display !== "inline")) wide.push(`${node.tagName} ${node.className}`); }
      return { wide, scroll: el.scrollWidth - el.clientWidth, page: document.documentElement.scrollWidth - innerWidth, window: edge.right - innerWidth };
    });
    assert.deepEqual(over.wide, [], `nothing runs past a letter's edge, ${size}`); assert.ok(over.scroll <= 0 && over.page <= 0 && over.window <= 0, JSON.stringify(over));
    assert.equal(await page.evaluate(() => window.taken ?? null), null, "a letter's script never runs"); assert.equal(await box.locator("table, script, img").count(), 0, "letters are shown as text");
    if (process.env.SCREENSHOTS) for (const [name, to] of [["top", 0], ["end", 99_999]]) { await box.evaluate((el, y) => { el.scrollTop = y; }, to); await page.screenshot({ path: join(process.env.SCREENSHOTS, `inbox-${size}-${name}.png`) }); }
    console.log(`ok ${size}: long links and addresses, forwarded, quoted and HTML letters`);
  }
  await page.getByPlaceholder(/^Reply to/).fill("Thank you."); assert.equal(await page.getByPlaceholder("Subject").inputValue(), "Re: Hello Ada");
  await page.getByRole("button", { name: "Send", exact: true }).click(); await page.getByText("Reply sent").waitFor();
  assert.equal(sent.inReplyTo, messages.at(-1).messageId, "the answer continues the campaign's conversation");
  console.log("ok answer");
} catch (error) { console.error(log); throw error; } finally {
  await browser?.close().catch(() => {});
  if (app && app.exitCode === null) { app.kill("SIGTERM"); await Promise.race([new Promise(done => app.once("exit", done)), wait(5_000)]); }
  rmSync(tmp, { recursive: true, force: true });
}
