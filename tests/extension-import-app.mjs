// The built Linki application, its database and the Linki browser extension together:
// confirm the LinkedIn profile in Setup, import, sync, continue an interrupted read, and check what was stored.
// The server runs as the client pilot. LinkedIn is a local fixture.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import Database from "better-sqlite3";
import bcrypt from "bcryptjs";
import { LIST, ORIGIN, STATS, browserWith } from "./fixtures/extension-browser.mjs";

const tmp = await mkdtemp(join(tmpdir(), "linki-extension-app-")), dbPath = join(tmp, "app.db");
const port = 3971, base = ORIGIN + "/leadops/linki", api = `http://127.0.0.1:${port}/leadops/linki/api`;
const email = "operator@example.invalid", secondEmail = "second@example.invalid";
const password = randomBytes(24).toString("hex"), secret = randomBytes(32).toString("hex");
let app, fixture, log = "";
try {
  const seed = new Database(dbPath);
  seed.exec("CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL, created_at TEXT DEFAULT (datetime('now')))");
  for (const user of [email, secondEmail]) seed.prepare("INSERT INTO users(id,email,password_hash) VALUES(?,?,?)").run(randomUUID(), user, bcrypt.hashSync(password, 10));
  seed.close();
  app = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "--hostname", "127.0.0.1", "--port", String(port)], {
    env: { PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: "production", LINKI_BASE_PATH: "/leadops/linki", LINKI_DEPLOYMENT_PROFILE: "normal",
      LINKI_LINKEDIN_AUTOMATION: "enabled", LINKI_PILOT: "enabled", LINKI_DB_PATH: dbPath, NEXTAUTH_URL: base + "/api/auth", NEXTAUTH_SECRET: secret, NEXT_TELEMETRY_DISABLED: "1", APP_VERSION: "dev", APP_REVISION: "b".repeat(40) },
    stdio: ["ignore", "pipe", "pipe"],
  });
  for (const stream of [app.stdout, app.stderr]) stream.on("data", data => { log = (log + data).slice(-3500); });
  let ready = false;
  for (let i = 0; i < 60 && !ready && app.exitCode === null; i++) {
    ready = await fetch(`${api}/auth/csrf`, { signal: AbortSignal.timeout(800) }).then(r => r.ok, () => false);
    if (!ready) await wait(300);
  }
  assert.ok(ready, "built app reached auth endpoint");

  let degree = "2nd", profile = "meridian-owner", total = 5, onPage = () => {};
  fixture = await browserWith({ total: () => total, appPort: port, degree: () => degree, profile: () => profile, onList: page => onPage(page) });
  const page = fixture.linki;
  /** Store screenshots, only when asked for. */
  const shot = async (name, tab = page) => { if (!process.env.SCREENSHOTS) return; await tab.setViewportSize({ width: 1280, height: 800 }); await tab.screenshot({ path: join(process.env.SCREENSHOTS, `store-${name}.png`) }); };
  if (process.env.SCREENSHOTS) { const about = await fixture.context.newPage(); await about.goto(fixture.welcomeUrl); await shot("1-agreement", about); await about.close(); }
  const signIn = async user => {
    await page.goto(base + "/login");
    await page.getByPlaceholder("you@example.com", { exact: true }).fill(user);
    await page.getByPlaceholder("Your password", { exact: true }).fill(password);
    await Promise.all([page.waitForURL(url => !url.pathname.endsWith("/login")), page.locator("button[type=submit]").click()]);
  };
  const call = (path, body) => page.evaluate(async ([url, body]) => {
    const res = await fetch(url, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : undefined);
    return { status: res.status, body: await res.json().catch(() => null) };
  }, [`${base}/api${path}`, body]);
  const importList = async url => {
    await page.getByRole("button", { name: "Import", exact: true }).click();
    await page.getByRole("button", { name: /Sales Navigator/ }).click();
    if (url) await page.getByPlaceholder("https://www.linkedin.com/sales/lists/people/...").fill(url);
    await page.getByRole("button", { name: "Start Import", exact: true }).click();
  };
  const syncList = async () => {
    await page.getByRole("button", { name: "Sync Status" }).click();
    await page.getByRole("button", { name: "Sync Now", exact: true }).click();
  };
  await signIn(email);
  const db = new Database(dbPath), listId = randomUUID();
  const members = () => db.prepare("SELECT count(*) n FROM list_targets WHERE list_id = ?").get(listId).n;
  try {
    db.prepare("INSERT INTO accounts (id, name, email) VALUES ('owner', 'Fixture owner', 'owner@example.invalid')").run();
    db.prepare("INSERT INTO lists (id, name) VALUES (?, 'Fixture list'), ('elsewhere', 'Another list')").run(listId);
    // One lead is already known, as after a CSV import: it must be updated, not duplicated.
    db.prepare("INSERT INTO targets (id, linkedin_url, sales_nav_url, full_name, summary) VALUES ('known', 'https://www.linkedin.com/in/ACwAAFIXTURE1', 'https://www.linkedin.com/sales/lead/ACwAAFIXTURE1,NAME_SEARCH,old', 'Old name', 'Kept')").run();
    db.prepare("INSERT INTO list_targets (list_id, target_id) VALUES (?, 'known')").run(listId);

    // Nothing is read for an account whose profile nobody confirmed.
    assert.equal((await call(`/lists/${listId}/browser-jobs`, { kind: "import", url: LIST, account_id: "owner" })).status, 409);
    await page.goto(`${base}/setup`);
    await page.getByText(/Version \d+\.\d+\.\d+ is running/).waitFor();
    await page.getByRole("button", { name: "See who is signed in" }).click();
    await page.getByRole("button", { name: "Yes, link this profile" }).waitFor({ timeout: 40_000 });
    assert.equal(db.prepare("SELECT li_profile p FROM accounts").get().p, null, "nothing is stored before the operator confirms");
    await page.getByRole("button", { name: "Yes, link this profile" }).click();
    await page.getByText("linkedin.com/in/meridian-owner").waitFor();
    await shot("2-setup"); console.log("ok setup");

    await page.goto(`${base}/lists/${listId}`);
    assert.equal(await page.getByRole("button", { name: "Sync Status" }).count(), 0, "a list without a link has nothing to sync");
    await importList(LIST + "?page=2&sortCriteria=X");
    await page.getByText("Import complete", { exact: true }).waitFor({ timeout: 60_000 });
    await page.getByText("4 added · 1 already in this list").first().waitFor();
    await page.getByText("Lead 5", { exact: true }).waitFor();
    assert.deepEqual(db.prepare("SELECT kind, status, total, next_page, account_id, url FROM browser_jobs").all(), [{ kind: "import", status: "done", total: 5, next_page: 2, account_id: "owner", url: LIST }]);
    assert.deepEqual(db.prepare("SELECT full_name, title, degree, summary, linkedin_url FROM targets WHERE id = 'known'").get(),
      { full_name: "Lead 1", title: "Director 1", degree: 2, summary: "Kept", linkedin_url: "https://www.linkedin.com/in/ACwAAFIXTURE1" });
    assert.equal(members(), 5); await shot("3-import");
    const { version } = JSON.parse(await readFile(new URL("../extension/manifest.json", import.meta.url), "utf8"));
    assert.deepEqual(db.prepare("SELECT extension_version v, app_revision r FROM browser_jobs").get(), { v: version, r: "b".repeat(40) }, "the record names the extension and the Linki that did the work");

    // The first import is followed by a sync without reloading the page. Two leads had been invited; one left the list.
    degree = "1st";
    db.prepare("UPDATE targets SET connection_requested_at = '2026-01-01' WHERE full_name IN ('Lead 1', 'Lead 2')").run();
    db.prepare("UPDATE list_targets SET list_id = 'elsewhere' WHERE target_id = (SELECT id FROM targets WHERE full_name = 'Lead 5')").run();
    await syncList();
    await page.getByText("Sync complete", { exact: true }).waitFor({ timeout: 60_000 });
    await page.getByText("4 matched · 1 not in this list · 4 connection status changed · 0 unchanged · 2 accepted your invitation").first().waitFor();
    assert.deepEqual(db.prepare("SELECT count(*) n, count(connected_at) c FROM targets WHERE degree = 1").get(), { n: 4, c: 2 });
    console.log("ok import, then sync without a reload");

    // The same two reads in the activity: what they did, what is in the list now, and a download without names.
    await page.goto(`${base}/activity`);
    await page.getByRole("button", { name: /^List sync/ }).click();
    await page.getByText("LinkedIn, in the operator's browser").waitFor(); await page.getByText("4, nobody twice").waitFor();
    await page.getByRole("button", { name: "Needs attention" }).click(); await page.getByText("Nothing needs your attention.").waitFor();
    const receipts = (await call("/activity?format=receipts")).body;
    assert.deepEqual(receipts.receipts.map(r => [r.kind, r.counts.changed, r.gaps]), [["list_sync", 4, []], ["import", 0, []]]);
    assert.doesNotMatch(JSON.stringify(receipts), /Fixture|meridian|Lead \d|operator@/);
    // A list from before accounts were kept is linked only after someone chose the account.
    db.prepare("UPDATE lists SET account_id = NULL WHERE id = ?").run(listId);
    await page.goto(`${base}/lists/${listId}`); await page.getByRole("combobox", { name: "LinkedIn account" }).selectOption({ label: "Fixture owner" });
    await page.getByText("No earlier import names this account.").waitFor(); assert.equal(db.prepare("SELECT account_id a FROM lists WHERE id = ?").get(listId).a, null);
    await page.getByRole("button", { name: "Link this list" }).click(); await page.getByRole("button", { name: "Link this list" }).waitFor({ state: "detached" });
    assert.equal(db.prepare("SELECT account_id a FROM lists WHERE id = ?").get(listId).a, "owner");
    console.log("ok activity, receipts and linking an older list");

    // The panel behind the extension's icon shows the same list, account and job, and its step opens in Linki.
    const panel = await fixture.context.newPage(); await panel.setViewportSize({ width: 384, height: 600 });
    await panel.goto(fixture.welcomeUrl.replace("welcome", "popup")); await panel.getByLabel("List").selectOption({ label: "Fixture list (4)" });
    await panel.getByText("linkedin.com/in/meridian-owner. This list belongs to it.").waitFor(); await panel.getByText("Relationship sync complete, 5 of 5 read").waitFor();
    await panel.getByText("The email finder is not connected on this server.").waitFor();
    if (process.env.SCREENSHOTS) await panel.screenshot({ path: join(process.env.SCREENSHOTS, "panel.png") });
    const [step] = await Promise.all([fixture.context.waitForEvent("page"), panel.getByRole("button", { name: /^Sync relationships/ }).click()]);
    await step.getByRole("button", { name: "Sync Now", exact: true }).waitFor(); assert.ok(!step.url().includes("do=")); await step.close(); if (!panel.isClosed()) await panel.close();
    console.log("ok panel");

    // LinkedIn is signed in as someone else: refused before the list is opened, and the page says so.
    profile = "someone-else";
    await syncList();
    await page.getByText("Sync paused", { exact: true }).waitFor({ timeout: 40_000 });
    await page.getByText("signed in to LinkedIn as linkedin.com/in/someone-else").first().waitFor();
    profile = "meridian-owner";

    // The tab is closed on page 2 of a longer list. After a reload the read continues and completes.
    total = 60;
    onPage = n => { if (n === 2) { onPage = () => {}; setTimeout(() => void fixture.context.pages().find(tab => tab.url().includes("/sales/lists/"))?.close(), 200); } };
    await importList();
    await page.getByText("Import paused", { exact: true }).waitFor({ timeout: 60_000 });
    await page.reload();
    await page.locator("section", { hasText: "Import paused" }).getByRole("button", { name: "Continue" }).click();
    await page.getByText("Import complete", { exact: true }).waitFor({ timeout: 90_000 });
    assert.equal(members(), 60); assert.equal(db.prepare("SELECT count(*) n FROM targets").get().n, 60, "nobody is stored twice");
    console.log("ok other account refused, interrupted import continued");

    const stored = () => db.prepare("SELECT li_profile, li_connections connections, li_pending pending, li_profile_views profile_views, li_views_period period, li_stats_source source FROM accounts WHERE id = 'owner'").get();
    await page.goto(base + "/");
    await page.getByText("Unknown", { exact: true }).first().waitFor();
    // The welcome tour describes campaigns and Apollo, so the pilot does not show it.
    assert.equal(await page.locator(".driver-popover").count(), 0, "no tour in the pilot");
    assert.equal(await page.getByText("Unknown", { exact: true }).count(), 3, "numbers nobody read are unknown, not zero");
    await page.getByRole("button", { name: "Sync", exact: true }).click();
    await page.getByText("1,278", { exact: true }).waitFor({ timeout: 60_000 });
    await page.getByText("Profile views, past 90 days").waitFor();
    await page.getByText(/^Read .* from LinkedIn in the browser\.$/).waitFor();
    assert.deepEqual(stored(), { li_profile: "meridian-owner", ...STATS, period: "Past 90 days", source: "browser" });
    if (process.env.SCREENSHOTS) { await page.setViewportSize({ width: 1280, height: 800 }); await page.getByText("Profile views, past 90 days").scrollIntoViewIfNeeded(); await page.mouse.wheel(0, 200); await page.waitForTimeout(300); }
    await shot("4-numbers");
    profile = "someone-else";
    db.prepare("UPDATE accounts SET li_pending = 3").run();
    await page.getByRole("button", { name: "Sync", exact: true }).click();
    await page.getByText("Nothing was changed.").waitFor({ timeout: 40_000 });
    assert.equal(stored().pending, 3, "numbers of another LinkedIn account are refused");
    console.log("ok account numbers");

    // An old canceled attempt does not count into the current one.
    const queued = randomUUID();
    db.prepare("INSERT INTO lists (id, name) VALUES (?, 'Queued list')").run(queued);
    const attempt = (id, status, batch, imported, error = null) => db.prepare("INSERT INTO list_imports (id, list_id, status, batch_index, total, imported, error, source, started_at) VALUES (?, ?, ?, ?, 100, ?, ?, 'linkedin', datetime('now'))").run(id, queued, status, batch, imported, error);
    const seen = async () => { const { body } = await call(`/lists/${queued}/import-status`); return [body.status, body.plan.importedSoFar, body.plan.remaining]; };
    attempt("old", "canceled", 1, 75);
    attempt("now", "error", 1, 25, "Stopped"); assert.deepEqual(await seen(), ["error", 25, 75]);
    attempt("next", "done", 1, 50); attempt("rest", "done", 2, 50);
    assert.deepEqual(await seen(), ["done", 100, 0]); assert.deepEqual(await seen(), ["done", 100, 0]);

    // The pilot: nothing leaves Linki, and a read belongs to the operator who started it.
    for (const [path, body] of [["/runs", { workflow_id: "x", list_id: listId, account_id: "owner" }], ["/targets/known/emails", { subject: "x", body: "x" }], ["/inbox/reply", {}], ["/accounts/owner/authenticate", {}], [`/lists/${listId}/apollo-enrich`, {}]])
      assert.equal((await call(path, body)).status, 403, path);
    const job = db.prepare("SELECT id FROM browser_jobs ORDER BY rowid DESC LIMIT 1").get().id;
    assert.equal((await call(`/browser-jobs/${job}`, { action: "batch", page: 1, total: 1, leads: [{ url: "javascript:alert(1)" }] })).status, 400);
    await page.context().clearCookies();
    await signIn(secondEmail);
    assert.equal((await call(`/browser-jobs/${job}`, { action: "confirm", profile: "meridian-owner", last: true })).status, 404, "another operator cannot touch this read");
    for (const path of [`/lists/${listId}/browser-jobs`, `/browser-jobs/${job}`, "/accounts/owner/browser-profile", "/accounts/owner/browser-stats", "/activity", `/lists/${listId}/account`]) assert.equal((await fetch(api + path, { method: "POST" })).status, 401, path);
    for (const path of ["/setup", "/panel"]) assert.equal((await fetch(api + path)).status, 401, path);
  } finally { db.close(); }
  console.log("PASS extension in the application: setup, import, sync, other account, continue, numbers, import status, pilot, second operator, anonymous");
} catch (error) {
  console.error((await fixture?.linki.innerText("body").catch(() => ""))?.slice(0, 2500));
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
