// The built Linki application, its database and the Linki browser extension together:
// sign in, open a list, press Start Import, and check what was stored. LinkedIn is a local fixture.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import Database from "better-sqlite3";
import bcrypt from "bcryptjs";
import { LIST, ORIGIN, STATS, browserWith } from "./fixtures/extension-browser.mjs";

const tmp = await mkdtemp(join(tmpdir(), "linki-extension-app-")), dbPath = join(tmp, "app.db");
const port = 3971, base = ORIGIN + "/leadops/linki", email = "operator@example.invalid";
const password = randomBytes(24).toString("hex"), secret = randomBytes(32).toString("hex");
let app, fixture, log = "";
try {
  const seed = new Database(dbPath);
  seed.exec("CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL, created_at TEXT DEFAULT (datetime('now')))");
  seed.prepare("INSERT INTO users(id,email,password_hash) VALUES(?,?,?)").run(randomUUID(), email, bcrypt.hashSync(password, 10));
  seed.close();
  app = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "--hostname", "127.0.0.1", "--port", String(port)], {
    env: { PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: "production", LINKI_BASE_PATH: "/leadops/linki", LINKI_DEPLOYMENT_PROFILE: "normal",
      LINKI_LINKEDIN_AUTOMATION: "enabled", LINKI_DB_PATH: dbPath, NEXTAUTH_URL: base + "/api/auth", NEXTAUTH_SECRET: secret, NEXT_TELEMETRY_DISABLED: "1", APP_VERSION: "dev" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  for (const stream of [app.stdout, app.stderr]) stream.on("data", data => { log = (log + data).slice(-3500); });
  let ready = false;
  for (let i = 0; i < 60 && !ready && app.exitCode === null; i++) {
    ready = await fetch(`http://127.0.0.1:${port}/leadops/linki/api/auth/csrf`, { signal: AbortSignal.timeout(800) }).then(r => r.ok, () => false);
    if (!ready) await wait(300);
  }
  assert.ok(ready, "built app reached auth endpoint");

  let degree = "2nd";
  fixture = await browserWith({ total: 5, appPort: port, degree: () => degree });
  const page = fixture.linki;
  await page.goto(base + "/login");
  await page.getByPlaceholder("you@example.com", { exact: true }).fill(email);
  await page.getByPlaceholder("Your password", { exact: true }).fill(password);
  await Promise.all([page.waitForURL(url => !url.pathname.endsWith("/login")), page.locator("button[type=submit]").click()]);
  const db = new Database(dbPath), listId = randomUUID();
  try {
    db.prepare("INSERT INTO lists (id, name) VALUES (?, 'Fixture list')").run(listId);
    // One lead is already known, as after a CSV import: it must be updated, not duplicated.
    db.prepare("INSERT INTO targets (id, linkedin_url, sales_nav_url, full_name, summary) VALUES ('known', 'https://www.linkedin.com/in/ACwAAFIXTURE1', 'https://www.linkedin.com/sales/lead/ACwAAFIXTURE1,NAME_SEARCH,old', 'Old name', 'Kept')").run();
    db.prepare("INSERT INTO list_targets (list_id, target_id) VALUES (?, 'known')").run(listId);
    await page.goto(`${base}/lists/${listId}`);
    await page.getByRole("button", { name: /import/i }).first().click();
    await page.getByRole("button", { name: /Sales Navigator/ }).click();
    await page.getByRole("option", { name: "This browser (Linki extension)" }).waitFor({ state: "attached" });
    await page.getByPlaceholder("https://www.linkedin.com/sales/lists/people/...").fill(LIST);
    await page.getByRole("button", { name: "Start Import", exact: true }).click();
    await page.getByText("Read 5 leads: 4 added, 1 already in this list and updated").waitFor({ timeout: 30_000 });
    await page.getByText("Lead 5", { exact: true }).waitFor();
    assert.deepEqual(db.prepare("SELECT status, count, total, imported, skipped, error, source FROM list_imports").all(),
      [{ status: "done", count: 5, total: 5, imported: 4, skipped: 1, error: null, source: "browser" }]);
    assert.deepEqual(db.prepare("SELECT full_name, title, degree, summary, linkedin_url FROM targets WHERE id = 'known'").get(),
      { full_name: "Lead 1", title: "Director 1", degree: 2, summary: "Kept", linkedin_url: "https://www.linkedin.com/in/ACwAAFIXTURE1" });
    assert.equal(db.prepare("SELECT count(*) n FROM list_targets WHERE list_id = ?").get(listId).n, 5);

    // The leads accepted meanwhile; one is no longer in the Linki list.
    degree = "1st";
    db.prepare("DELETE FROM list_targets WHERE list_id = ? AND target_id = (SELECT id FROM targets WHERE full_name = 'Lead 5')").run(listId);
    await page.reload();
    await page.getByRole("button", { name: "Sync Status" }).click();
    await page.getByRole("option", { name: "This browser (Linki extension)" }).waitFor({ state: "attached" });
    await page.getByRole("button", { name: "Sync Now", exact: true }).click();
    await page.getByText("Synced 4 leads: 4 newly connected. 1 leads on LinkedIn are not in this list yet").waitFor({ timeout: 30_000 });
    assert.equal(db.prepare("SELECT count(*) n FROM targets WHERE degree = 1 AND connected_at IS NOT NULL").get().n, 4);
    assert.equal(db.prepare("SELECT count(*) n FROM list_imports").get().n, 1, "a sync is not an import");

    db.prepare("INSERT INTO accounts (id, name, email) VALUES ('owner', 'Fixture owner', 'owner@example.invalid')").run();
    const stored = () => db.prepare("SELECT li_profile, li_connections connections, li_pending pending, li_profile_views profile_views FROM accounts WHERE id = 'owner'").get();
    await page.goto(base + "/");
    // A new operator is welcomed with a tour that covers the page.
    await page.locator(".driver-popover").waitFor();
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Sync", exact: true }).click();
    await page.getByRole("button", { name: "Yes, save" }).waitFor({ timeout: 40_000 });
    assert.equal(stored().connections, null, "nothing is stored before the profile is confirmed");
    await page.getByRole("button", { name: "Yes, save" }).click();
    await page.getByText("1,278", { exact: true }).waitFor();
    assert.deepEqual(stored(), { li_profile: "meridian-owner", ...STATS });
    db.prepare("UPDATE accounts SET li_profile = 'someone-else', li_pending = 3").run();
    await page.getByRole("button", { name: "Sync", exact: true }).click();
    await page.getByText("which is not this account").waitFor({ timeout: 40_000 });
    assert.equal(stored().pending, 3, "numbers of another LinkedIn account are refused");
  } finally { db.close(); }
  assert.equal((await fetch(`http://127.0.0.1:${port}/leadops/linki/api/lists/${listId}/import-browser`, { method: "POST" })).status, 401, "anonymous import is refused");
  console.log("PASS extension in the application: import, list sync, account counters, other account refused, anonymous refused");
} catch (error) {
  console.error(log.replaceAll(password, "[redacted]").replaceAll(secret, "[redacted]"));
  throw error;
} finally {
  await fixture?.context.close();
  if (app && app.exitCode === null && app.signalCode === null) {
    const exit = new Promise(resolve => app.once("exit", resolve)); app.kill("SIGTERM");
    await Promise.race([exit, wait(3000)]);
    if (app.exitCode === null && app.signalCode === null) app.kill("SIGKILL");
  }
  await rm(tmp, { recursive: true, force: true });
}
