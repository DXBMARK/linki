// How a person gets, installs, changes and updates the extension, from the first download to the next version.
// First the package for any address on its own, then the built Linki application with the package it hands out.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import Database from "better-sqlite3";
import bcrypt from "bcryptjs";
import { ORIGIN, browserWith } from "./fixtures/extension-browser.mjs";
import { fullExtension, idOf } from "./fixtures/extension-files.mjs";

const tmp = mkdtempSync(join(tmpdir(), "linki-extension-install-"));
const latest = JSON.parse(readFileSync("extension/manifest.json", "utf8")).version, PATH = "/leadops/linki";
let app, open, log = "";
/** One browser at a time. Closing it and coming back with the same profile is the restart. */
const start = async options => { await open?.context.close(); return open = await browserWith({ total: 1, agree: false, ...options }); };
/** What the page hears when it asks for the extension. */
const answers = page => page.evaluate(() => new Promise(done => {
  const heard = [];
  addEventListener("message", ({ data, origin }) => { if (origin === location.origin && data?.from === "linki-extension" && data.type === "ready") heard.push(data); });
  postMessage({ from: "linki-page", type: "ping" }, location.origin);
  setTimeout(() => done(heard), 700);
}));
const at = async (context, address) => { const page = await context.newPage(); await page.goto(address); const heard = await answers(page); await page.close(); return heard; };

try {
  // 1. The package for any address.
  const any = fullExtension(null), id = idOf(any), profileDir = join(tmp, "any");
  await start({ extension: any, profileDir, asks: true });
  let { context, welcomeUrl } = open;
  assert.equal(new URL(welcomeUrl).hostname, id, "the identity does not depend on the folder");
  const first = "https://linki.first-customer.example", second = "https://leads.second-customer.example";
  assert.deepEqual(await at(context, first + PATH), [], "it is on no page before anybody chose an address");
  let welcome = await context.newPage(); await welcome.goto(welcomeUrl);
  await welcome.getByRole("button", { name: "Agree and turn on" }).click();
  await welcome.getByText("Enter the address of your Linki").waitFor();
  for (const wrong of ["http://linki.example.com", "https://linki.example.com:8443", "https://www.linkedin.com", "localhost", "192.168.1.5", "https://name:word@linki.example.com", "javascript:alert(1)", "https://*.example.com"]) {
    await welcome.getByLabel("Address of your Linki").fill(wrong);
    await welcome.getByRole("button", { name: "Agree and turn on" }).click();
    await welcome.getByText("Enter the address of your Linki").waitFor();
    assert.equal(await welcome.evaluate(async () => (await chrome.storage.local.get()).agreed ?? null), null, `${wrong} is not an address of a Linki`);
  }
  // Chrome's own question has no answer in a browser without a window, so the test gives Chrome the permission on its Extensions page.
  // The click below still goes through chrome.permissions.request, which then finds it given.
  const allow = async origin => { const page = await context.newPage(); await page.goto("chrome://extensions"); await page.evaluate(([id, site]) => chrome.developerPrivate.addHostPermission(id, site), [id, `${origin}/*`]); await page.close(); };
  const chooseAddress = async (origin, typed = origin) => {
    await allow(origin);
    await welcome.getByLabel("Address of your Linki").fill(typed);
    await welcome.getByRole("button", { name: "Agree and turn on" }).click();
    await welcome.getByText("The extension is on.").waitFor();
  };
  // As copied from the address bar, with a page after it.
  await chooseAddress(first, `  ${first}${PATH}/lists/one?tab=two `);
  await welcome.getByText("linki.first-customer.example").waitFor();
  const on = [{ from: "linki-extension", type: "ready", version: latest, protocol: 2, on: true }];
  for (const page of [PATH, `${PATH}?a=b`, `${PATH}/lists/one`]) assert.deepEqual(await at(context, first + page), on, `it answers on ${page}`);
  for (const other of [first, `${first}/another`, `${first}${PATH}-other`, second + PATH, ORIGIN + PATH]) assert.deepEqual(await at(context, other), [], `it is not on ${other}`);
  console.log("ok any address: asked once, wrong addresses refused, only that Linki");

  await start({ extension: any, profileDir }); ({ context } = open);
  assert.deepEqual(await at(context, first + PATH), on, "a restart changes nothing");
  assert.equal(open.welcomePages().length, 0, "and it does not ask again");
  welcome = await context.newPage(); await welcome.goto(welcomeUrl);
  await welcome.getByRole("button", { name: "Turn off" }).click();
  assert.equal((await at(context, first + PATH))[0].on, false, "turned off, it says so");
  await chooseAddress(second);
  assert.deepEqual([await at(context, second + PATH), await at(context, first + PATH)], [on, []], "a new address takes the place of the old one");
  assert.deepEqual((await welcome.evaluate(() => chrome.permissions.getAll())).origins.sort(), [`${second}/*`, "https://www.linkedin.com/*"], "the permission for the old address is given back");

  // The next version, from another folder.
  const next = fullExtension(null, "9.0.0"); assert.equal(idOf(next), id);
  await start({ extension: next, profileDir }); ({ context } = open);
  assert.deepEqual(await at(context, second + PATH), [{ ...on[0], version: "9.0.0" }], "an update keeps the address and stays on");
  assert.equal(open.welcomePages().length, 0, "and it does not ask again");
  console.log("ok any address: restart, change of address and update");

  // 2. The built application and the package it hands out.
  const dbPath = join(tmp, "app.db"), port = 3975, base = ORIGIN + PATH, email = "operator@example.invalid", password = randomBytes(24).toString("hex");
  const seed = new Database(dbPath);
  seed.exec("CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL, created_at TEXT DEFAULT (datetime('now')))");
  seed.prepare("INSERT INTO users(id,email,password_hash) VALUES(?,?,?)").run(randomUUID(), email, bcrypt.hashSync(password, 10)); seed.close();
  app = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "--hostname", "127.0.0.1", "--port", String(port)], {
    env: { PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: "production", LINKI_BASE_PATH: PATH, LINKI_DEPLOYMENT_PROFILE: "normal", LINKI_LINKEDIN_AUTOMATION: "enabled", LINKI_DB_PATH: dbPath,
      NEXTAUTH_URL: base + "/api/auth", NEXTAUTH_SECRET: randomBytes(32).toString("hex"), NEXT_TELEMETRY_DISABLED: "1", APP_VERSION: "dev", APP_REVISION: "b".repeat(40) }, stdio: ["ignore", "pipe", "pipe"] });
  for (const stream of [app.stdout, app.stderr]) stream.on("data", data => { log = (log + data).slice(-3500); });
  const local = `http://127.0.0.1:${port}${PATH}/api`;
  let ready = false;
  for (let i = 0; i < 60 && !ready && app.exitCode === null; i++) { ready = await fetch(`${local}/auth/csrf`, { signal: AbortSignal.timeout(800) }).then(r => r.ok, () => false); if (!ready) await wait(300); }
  assert.ok(ready, "built app reached auth endpoint");
  for (const path of ["/extension", "/extension/download"]) { const res = await fetch(local + path, { redirect: "manual" }); assert.equal(res.status, 401, `${path} needs a signed-in person`); }

  const own = join(tmp, "own"), card = state => open.linki.locator(`[data-extension-state="${state}"]`);
  const visit = async (options, page = "/setup") => { await start({ appPort: port, profileDir: own, ...options }); await open.linki.goto(base + page); return open.linki; };
  const shot = async name => { if (process.env.SCREENSHOTS) for (const [size, width] of [["desktop", 1280], ["mobile", 390]]) { await open.linki.setViewportSize({ width, height: 900 }); await open.linki.screenshot({ path: join(process.env.SCREENSHOTS, `extension-${name}-${size}.png`), fullPage: true }); } };
  const fits = async () => { for (const width of [1200, 390]) { await open.linki.setViewportSize({ width, height: 800 }); assert.ok(await open.linki.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `nothing runs past the edge at ${width}`); } await open.linki.setViewportSize({ width: 1200, height: 800 }); };

  await start({ appPort: port, profileDir: own, extension: false });
  let page = open.linki;
  await page.goto(base + "/login");
  await page.getByPlaceholder("you@example.com", { exact: true }).fill(email);
  await page.getByPlaceholder("Your password", { exact: true }).fill(password);
  await Promise.all([page.waitForURL(url => !url.pathname.endsWith("/login")), page.locator("button[type=submit]").click()]);
  await page.goto(base + "/setup");
  await card("missing").getByText("Linki cannot see an extension").waitFor();
  await page.getByText("Not running in this browser").first().waitFor();
  await fits(); await shot("missing");
  const [download] = await Promise.all([page.waitForEvent("download"), card("missing").getByRole("link", { name: `Download version ${latest}` }).click()]);
  const zip = join(tmp, "download.zip"); await download.saveAs(zip);
  const host = new URL(ORIGIN).host, bytes = readFileSync(zip), told = await page.evaluate(async url => (await fetch(url)).json(), `${base}/api/extension`);
  assert.equal(download.suggestedFilename(), `linki-extension-${latest}-${host}.zip`);
  assert.deepEqual([told.latest, told.host, told.file, told.sha256], [latest, host, download.suggestedFilename(), createHash("sha256").update(bytes).digest("hex")]);
  const got = fullExtension(bytes), manifest = JSON.parse(readFileSync(join(got, "manifest.json"), "utf8"));
  assert.deepEqual(manifest.host_permissions, ["https://www.linkedin.com/*", `${ORIGIN}/*`]); assert.equal(manifest.optional_host_permissions, undefined);
  assert.equal(idOf(got), id, "every package is the same extension to Chrome");
  await card("missing").getByText(told.sha256).waitFor({ state: "attached" });
  console.log("ok download: signed-in people only, made for this address, checksum as shown");

  page = await visit({ extension: got, asks: true });
  await card("disabled").waitFor(); await page.getByText("Installed, but not turned on").first().waitFor();
  welcome = open.welcomePages()[0] ?? await open.context.newPage(); if (welcome.url() !== open.welcomeUrl) await welcome.goto(open.welcomeUrl);
  assert.equal(await welcome.getByLabel("Address of your Linki").isVisible(), false, "a package for one address does not ask for it");
  await welcome.getByRole("button", { name: "Agree and turn on" }).click(); await welcome.getByText("The extension is on.").waitFor(); await welcome.close();
  await page.bringToFront(); await page.getByRole("button", { name: "Check again" }).click();
  await card("current").waitFor(); await page.getByText("Up to date").first().waitFor(); await fits(); await shot("current");
  page = await visit({ extension: got }, "/settings?tab=integrations");
  await page.getByText("Up to date").first().waitFor(); await fits();
  console.log("ok installed: off until agreed, then up to date, also after a restart and in Integrations");

  // Versions before the newest one. The message format of all three is the same, so only the version can tell them apart.
  page = await visit({ extension: fullExtension(host, "1.4.0") });
  await card("required").waitFor(); await page.getByText("Update required").first().waitFor(); await shot("required");
  assert.equal(await page.getByText("Up to date").count(), 0);
  page = await visit({ extension: fullExtension(host, "1.4.2") });
  await card("available").waitFor(); await page.getByText("Update available").first().waitFor(); await shot("available");
  assert.equal(await page.getByText("Up to date").count(), 0);
  page = await visit({ extension: fullExtension(host, "9.0.0") });
  await card("current").getByText("newer than the one this Linki hands out").waitFor();
  page = await visit({ extension: got });
  await card("current").waitFor(); assert.equal(open.welcomePages().length, 0, "the update stays on without asking");
  console.log("ok versions: 1.4.0 must be updated, 1.4.2 can be, the newest is up to date");

  await page.route("**/api/extension", route => route.fulfill({ status: 503, json: {} })); await page.reload();
  await card("unchecked").waitFor(); assert.equal(await page.getByText("Up to date").count(), 0);
  // To Chrome a package for another Linki is the same extension. It must not find the agreement for this one.
  const elsewhere = fullExtension("linki.first-customer.example"); await visit({ extension: elsewhere, asks: true });
  assert.deepEqual((await at(open.context, first + PATH)).map(a => a.on), [false], "the agreement was for another Linki"); assert.deepEqual(await at(open.context, second + PATH), []);
  page = await visit({ extension: got }); await card("current").waitFor();
  // An extension from before 1.5.0 has another identity, so it stays beside the new one until somebody removes it.
  const early = fullExtension(host, "1.4.2"), its = join(early, "manifest.json"), { key: _, ...rest } = JSON.parse(readFileSync(its, "utf8")); writeFileSync(its, JSON.stringify(rest));
  page = await visit({ extension: `${got},${early}` });
  await card("twice").waitFor(); await page.getByText("Two versions are running").first().waitFor();
  page = await visit({ extension: false });
  await card("missing").getByText(`This browser last had version ${latest}`).waitFor();
  await card("missing").getByText("Choose Load unpacked and select the folder.").waitFor();
  console.log("ok states: no answer from Linki, two versions, removed or switched off");
} catch (error) {
  console.error(log); throw error;
} finally {
  await open?.context.close().catch(() => {});
  if (app && app.exitCode === null) { app.kill("SIGTERM"); await Promise.race([new Promise(done => app.once("exit", done)), wait(5_000)]); }
  rmSync(tmp, { recursive: true, force: true });
}
