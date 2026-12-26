// The Export button and the company links in the built application, in a real browser, with invented people only.
// SCREENSHOTS=<dir> keeps pictures and SAMPLES=<dir> keeps the downloaded files. Nothing leaves this machine.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import Database from "better-sqlite3";
import jwt from "next-auth/jwt";
import Papa from "papaparse";
import { chromium } from "playwright";

const tmp = await mkdtemp(join(tmpdir(), "linki-export-browser-")), dbPath = join(tmp, "app.db"), port = 3979, root = process.env.LINKI_BASE_PATH ?? "/leadops/linki", base = `http://127.0.0.1:${port}${root}`, secret = randomBytes(32).toString("hex");
const shots = process.env.SCREENSHOTS, samples = process.env.SAMPLES;
for (const dir of [shots, samples]) if (dir) await mkdir(dir, { recursive: true });
let app, log = "", browser;
const ids = n => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
try {
  const seed = new Database(dbPath);
  seed.exec("CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL, created_at TEXT DEFAULT (datetime('now'))); INSERT INTO users (id, email, password_hash) VALUES ('op', 'operator@example.invalid', 'none')");
  seed.close();
  app = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "--hostname", "127.0.0.1", "--port", String(port)], { stdio: ["ignore", "pipe", "pipe"],
    env: { PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: "production", LINKI_BASE_PATH: root, LINKI_DEPLOYMENT_PROFILE: "normal", LINKI_DB_PATH: dbPath, NEXTAUTH_URL: base + "/api/auth", NEXTAUTH_SECRET: secret, NEXT_TELEMETRY_DISABLED: "1", APP_VERSION: "dev" } });
  for (const stream of [app.stdout, app.stderr]) stream.on("data", d => { log = (log + d).slice(-3000); });
  let up = false;
  for (let i = 0; i < 80 && !up; i++) { up = await fetch(`${base}/api/auth/csrf`, { signal: AbortSignal.timeout(800) }).then(r => r.ok, () => false); if (!up) await wait(250); }
  assert.ok(up, "the built app did not start");
  const token = await jwt.encode({ secret, token: { sub: "op", email: "operator@example.invalid" }, maxAge: 900 }), name = `${root ? "linki-auth" : "next-auth"}.session-token`;
  assert.equal((await fetch(`${base}/api/lists`, { headers: { cookie: `${name}=${token}` } })).status, 200);

  const db = new Database(dbPath);
  const lists = [[ids(1), "Demo property investors", 25], [ids(2), "Demo relocation prospects", 25], [ids(3), "قائمة العملاء التجريبية", 21], [ids(4), "Demo mail test", 1]];
  const companies = ["Harbour & Vale", "Meridian Homes", "Falcon Gate Real Estate", "Cedar Capital", "Cedar Capital LLC", "دار الواحة العقارية", "Self-employed"];
  const first = ["Amelia", "Omar", "Priya", "Daniel", "Sofia", "مريم", "خالد"], last = ["Hart", "Haddad", "Raman", "Okoro", "Lindqvist", "المنصوري", "السالم"];
  let n = 100;
  for (const [id, listName, size] of lists) {
    db.prepare("INSERT INTO lists (id, name) VALUES (?, ?)").run(id, listName);
    for (let i = 0; i < size; i++) {
      const target = ids(++n), k = n % 7, company = size === 1 ? "Demo Own Company" : i % 9 === 8 ? null : companies[n % companies.length];
      db.prepare("INSERT INTO targets (id, linkedin_url, sales_nav_url, first_name, last_name, full_name, title, company, location, degree, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
        .run(target, `https://www.linkedin.com/in/demo-${n}`, `https://www.linkedin.com/sales/lead/demo${n},NAME`, first[k], `${last[k]} ${n}`, `${first[k]} ${last[k]} ${n}`, i % 2 ? "Director" : "مدير", company, i % 2 ? "London, United Kingdom" : "دبي، الإمارات", (n % 3) + 1, "2026-12-01 10:00:00");
      db.prepare("INSERT INTO list_targets (list_id, target_id) VALUES (?, ?)").run(id, target);
    }
  }
  db.prepare("INSERT INTO workflows (id, name, is_test) VALUES ('w', 'Demo mail test', 1)").run();
  db.prepare("INSERT INTO runs (id, workflow_id, list_id, status) VALUES ('r', 'w', ?, 'completed')").run(ids(4));
  // The introductions of a first visit have been seen, as after the first day.
  for (const seen of ["dashboard", "lists", "contacts", "companies", "activity"]) db.prepare("INSERT INTO app_settings (key, value) VALUES (?, '1')").run(`tour_seen_${seen}`);

  browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } : {});
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, acceptDownloads: true });
  await context.addCookies([{ name, value: token, url: base }]);
  const page = await context.newPage();
  const go = path => page.goto(base + path, { waitUntil: "networkidle" });
  const shot = async file => { if (!shots) return; await wait(400); await page.screenshot({ path: join(shots, file) }); };
  const dialog = () => page.getByRole("dialog");
  const count = () => dialog().locator("[data-export-count]").getAttribute("data-export-count").then(Number);
  const open = async () => { await page.getByRole("button", { name: "Export", exact: true }).click(); await dialog().locator("[data-export-count]").waitFor(); };
  let prefix = "";
  const download = async format => {
    await dialog().getByLabel(format === "csv" ? "CSV (.csv)" : "Excel (.xlsx)").check();
    const [file] = await Promise.all([page.waitForEvent("download"), dialog().getByRole("button", { name: "Download" }).click()]);
    if (samples) await file.saveAs(join(samples, `${prefix}-${file.suggestedFilename()}`));
    return readFile(await file.path());
  };
  const rowsOf = buffer => Papa.parse(buffer.toString("utf8").replace(/^\uFEFF/, ""), { header: true, skipEmptyLines: true }).data;

  // One list: the button stands beside Import, without selecting anything.
  for (const [id, , size] of lists.slice(0, 3)) {
    await go(`/lists/${id}`);
    assert.ok(await page.getByRole("button", { name: "Import" }).first().isVisible());
    await open(); assert.equal(await count(), size);
    prefix = `list-${size}-${id.slice(-1)}`;
    const rows = rowsOf(await download("csv"));
    const stored = db.prepare("SELECT t.full_name, t.title, t.company, t.location, t.sales_nav_url FROM targets t JOIN list_targets l ON l.target_id = t.id WHERE l.list_id = ? ORDER BY t.created_at DESC, t.rowid").all(id);
    assert.deepEqual(rows.map(r => [r["Full name"], r.Title, r.Company, r.Location, r["Sales Nav URL"]]), stored.map(s => [s.full_name, s.title, s.company ?? "", s.location, s.sales_nav_url]), "the file is what the application holds");
  }
  console.log("ok lists of 25, 25 and 21 downloaded and equal to the database");

  // Selected and filtered.
  await go(`/lists/${ids(1)}`);
  await page.locator("tbody input[type=checkbox]").nth(0).check(); await page.locator("tbody input[type=checkbox]").nth(1).check();
  await open(); assert.equal(await count(), 2); await dialog().getByRole("button", { name: "Cancel" }).click();
  await go(`/lists/${ids(1)}`);
  await page.getByPlaceholder("Search name, company…").fill("Meridian");
  await open(); const meridian = db.prepare("SELECT count(*) n FROM targets t JOIN list_targets l ON l.target_id = t.id WHERE l.list_id = ? AND t.company = 'Meridian Homes'").get(ids(1)).n;
  assert.equal(await count(), meridian); await shot("list-export-desktop.png"); await dialog().getByRole("button", { name: "Cancel" }).click();

  // The Lists page: several lists, and everything without the test contact.
  await go("/lists"); await open(); assert.equal(await count(), 71);
  await dialog().getByLabel("Include test contacts").check(); await page.locator('[data-export-count="72"]').waitFor();
  await dialog().getByLabel("Include test contacts").uncheck(); await page.locator('[data-export-count="71"]').waitFor();
  await shot("lists-export-all.png");
  await dialog().getByLabel("Chosen lists").check(); await dialog().getByRole("checkbox", { name: /Demo mail test/ }).uncheck(); await dialog().getByRole("checkbox", { name: /قائمة/ }).uncheck();
  await page.locator('[data-export-count="50"]').waitFor(); await shot("lists-export-chosen.png");
  prefix = "two-lists"; assert.equal(rowsOf(await download("csv")).length, 50);
  await open(); prefix = "all-contacts"; assert.equal((await download("xlsx")).subarray(0, 2).toString(), "PK");
  console.log("ok several lists and everything, the test contact only on request");

  // Companies: preview, link, both directions, export, undo.
  await go("/companies");
  await page.getByRole("button", { name: "Link contacts" }).click(); await dialog().getByText("can be linked").waitFor();
  assert.equal(db.prepare("SELECT count(*) n FROM companies").get().n, 0, "a preview adds nothing");
  await dialog().getByText("Left for you").click(); await shot("companies-preview.png");
  await dialog().getByRole("button", { name: /^Link \d+ contacts$/ }).click(); await dialog().getByRole("button", { name: "Undo" }).waitFor();
  const made = db.prepare("SELECT name FROM companies").all().map(c => c.name);
  assert.deepEqual(made.sort(), ["Falcon Gate Real Estate", "Harbour & Vale", "Meridian Homes", "دار الواحة العقارية"].sort(), "doubtful names are left alone");
  await dialog().getByRole("button", { name: "Close" }).click();
  await shot("companies-linked.png");
  await page.getByRole("link", { name: "Meridian Homes" }).click(); await page.waitForURL(/\/companies\/[0-9a-f-]+$/);
  const person = db.prepare("SELECT t.id, t.full_name FROM targets t JOIN companies c ON c.id = t.company_id WHERE c.name = 'Meridian Homes' ORDER BY t.full_name LIMIT 1").get();
  await page.getByRole("link", { name: person.full_name }).first().click(); await page.waitForURL(new RegExp(person.id));
  await page.getByRole("link", { name: "Meridian Homes" }).first().click(); await page.waitForURL(/\/companies\//);
  await go("/contacts");
  await page.getByRole("link", { name: "Meridian Homes" }).first().click(); await page.waitForURL(/\/companies\//);
  await go("/companies"); await open(); assert.equal(await count(), 4); prefix = "companies";
  for (const row of rowsOf(await download("csv"))) assert.equal(Number(row.Contacts), db.prepare("SELECT count(*) n FROM targets t JOIN companies c ON c.id = t.company_id WHERE c.name = ?").get(row.Company).n);
  await open(); await download("xlsx");
  await go("/contacts"); await open(); prefix = "contacts-linked"; await download("csv");
  console.log("ok preview, link, navigation both ways and company files");

  await go("/activity"); await page.getByText(/^Companies, CSV, everything$/).first().waitFor(); await shot("activity-exports.png");

  await go("/companies"); await page.getByRole("button", { name: "Link contacts" }).click(); await dialog().getByRole("button", { name: "Undo" }).click(); await dialog().getByRole("button", { name: /^Link \d+ contacts$/ }).waitFor();
  assert.equal(db.prepare("SELECT count(*) n FROM companies").get().n, 0); assert.equal(db.prepare("SELECT count(*) n FROM targets WHERE company_id IS NOT NULL").get().n, 0);
  console.log("ok undone");

  // A phone: the button is there, the dialog fits, nothing runs off the side.
  await page.setViewportSize({ width: 390, height: 844 });
  for (const [path, file] of [["/lists", "phone-lists.png"], [`/lists/${ids(1)}`, "phone-list.png"], ["/contacts", "phone-contacts.png"], ["/companies", "phone-companies.png"]]) {
    await go(path);
    assert.ok(await page.getByRole("button", { name: "Export", exact: true }).isVisible(), path);
    await shot(file);
    await open();
    const box = await dialog().locator(".modal-box").boundingBox();
    assert.ok(box.x >= 0 && box.x + box.width <= 390, `${path} dialog is ${box.width} wide`);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${path} scrolls sideways`);
    if (path === "/lists") await shot("phone-export-dialog.png");
    await dialog().getByRole("button", { name: "Cancel" }).click();
  }
  console.log("ok phone layout");
  db.close();
  console.log("PASS export and company links in the browser");
} catch (error) {
  console.error(log.replaceAll(secret, "[redacted]")); throw error;
} finally {
  await browser?.close();
  if (app && app.exitCode === null) { const gone = new Promise(resolve => app.once("exit", resolve)); app.kill("SIGKILL"); await gone; }
  await rm(tmp, { recursive: true, force: true });
}
