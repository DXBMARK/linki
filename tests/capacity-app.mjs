// The built application with lists of 1,000 and 2,000 invented leads: read in pages, cut off by a killed server, continued,
// read again, looked through page by page and exported. It also shows the limit of one email lookup. Nothing leaves this machine.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import Database from "better-sqlite3";
import jwt from "next-auth/jwt";
import Papa from "papaparse";

const tmp = await mkdtemp(join(tmpdir(), "linki-capacity-")), dbPath = join(tmp, "app.db"), port = 3978, root = process.env.LINKI_BASE_PATH ?? "/leadops/linki", base = `http://127.0.0.1:${port}${root}`, secret = randomBytes(32).toString("hex");
let app, log = "";
const boot = async () => {
  app = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "--hostname", "127.0.0.1", "--port", String(port)], { stdio: ["ignore", "pipe", "pipe"],
    env: { PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: "production", LINKI_BASE_PATH: root, LINKI_DEPLOYMENT_PROFILE: "normal", LINKI_LINKEDIN_AUTOMATION: "enabled", LINKI_ENRICH_EVERYONE: "enabled", LINKI_DB_PATH: dbPath, NEXTAUTH_URL: base + "/api/auth", NEXTAUTH_SECRET: secret, NEXT_TELEMETRY_DISABLED: "1", APP_VERSION: "dev",
      LINKI_OPENENRICH_URL: "http://127.0.0.1:1", LINKI_OPENENRICH_TOKEN: "fixture", LINKI_LEADS_DB_HOST: "127.0.0.1", PGPORT: "1", LINKI_LEADS_DB_PASSWORD: "fixture", LINKI_LEADS_PROJECT: "00000000-0000-4000-8000-00000000000a" } });
  for (const stream of [app.stdout, app.stderr]) stream.on("data", d => { log = (log + d).slice(-3000); });
  for (let i = 0; i < 80; i++) { if (await fetch(`${base}/api/auth/csrf`, { signal: AbortSignal.timeout(800) }).then(r => r.ok, () => false)) return; await wait(250); }
  throw new Error("the built app did not start");
};
const stop = async signal => { if (app && app.exitCode === null && app.signalCode === null) { const gone = new Promise(resolve => app.once("exit", resolve)); app.kill(signal); await gone; } };
try {
  const seed = new Database(dbPath);
  seed.exec("CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL, created_at TEXT DEFAULT (datetime('now'))); INSERT INTO users (id, email, password_hash) VALUES ('op', 'operator@example.invalid', 'none')"); seed.close();
  await boot();
  const cookie = `${root ? "linki-auth" : "next-auth"}.session-token=${await jwt.encode({ secret, token: { sub: "op", email: "operator@example.invalid" }, maxAge: 900 })}`;
  const ask = async (path, body) => { const res = await fetch(`${base}/api${path}`, { method: body ? "POST" : "GET", headers: { cookie, ...(body && { "Content-Type": "application/json" }) }, body: body && JSON.stringify(body) }); return { status: res.status, text: await res.text() }; };
  const good = async (path, body) => { const { status, text } = await ask(path, body); assert.ok(status < 300, `${path} ${status} ${text.slice(0, 200)}`); return JSON.parse(text); };
  await good("/lists");
  const db = new Database(dbPath);
  db.prepare("INSERT INTO accounts (id, name, email, li_profile) VALUES ('li', 'Demo', 'demo@example.invalid', 'demo-operator')").run();
  db.prepare("INSERT INTO app_settings (key, value) VALUES ('daily_import_cap', '10000') ON CONFLICT(key) DO UPDATE SET value = '10000'").run();
  // Many people share a name, so a page boundary often falls between two of them.
  const lead = (size, n) => ({ url: `https://www.linkedin.com/sales/lead/Demo${size}x${n},NAME_SEARCH,k${n}`, name: `Demo Person ${n % 40}`, title: "Director", company: `Company ${n % 300}`, location: "London, England", degree: (n % 3) + 1 });
  for (const size of [1000, 2000]) {
    const list = `list-${size}`, url = `https://www.linkedin.com/sales/lists/people/70000000000000${size}`, pages = Math.ceil(size / 25); db.prepare("INSERT INTO lists (id, name) VALUES (?, ?)").run(list, `Demo ${size}`);
    const open = kind => good(`/lists/${list}/browser-jobs`, { kind, url, account_id: "li", extension_version: "1.4.0" });
    const read = async (job, from, to) => { for (let page = from; page <= to; page++) { await good(`/browser-jobs/${job}`, { action: "batch", page, total: size, leads: Array.from({ length: Math.min(25, size - (page - 1) * 25) }, (_, i) => lead(size, (page - 1) * 25 + i + 1)) }); if (page % 10 === 0 || page === pages) await good(`/browser-jobs/${job}`, { action: "confirm", profile: "demo-operator", last: page === pages }); } };
    const members = () => db.prepare("SELECT count(*) n, count(DISTINCT target_id) d FROM list_targets WHERE list_id = ?").get(list);
    const began = performance.now(), { job } = await open("import"), half = pages / 2 + 3; await read(job.id, 1, half);
    await stop("SIGKILL"); await boot(); assert.equal(members().n, Math.floor(half / 10) * 250, "only checked pages were kept");
    db.prepare("UPDATE browser_jobs SET updated_at = datetime('now', '-10 minutes') WHERE id = ?").run(job.id);
    const { job: more } = await open("import"); assert.equal(more.id, job.id, "the same job continues"); await read(more.id, Math.floor(half / 10) * 10 + 1, pages);
    assert.deepEqual(members(), { n: size, d: size }); const imported = performance.now() - began;
    const { job: second } = await open("sync"); await read(second.id, 1, pages); const { sync } = await good(`/lists/${list}/browser-jobs`);
    assert.deepEqual([sync.status, sync.read, sync.added, sync.changed, sync.unchanged], ["done", size, 0, 0, size]); assert.deepEqual(members(), { n: size, d: size });
    const receipt = (await good("/activity")).activity?.find(a => a.id === second.id); if (receipt) assert.equal(receipt.extension_version, "1.4.0");
    const seen = new Set(); let slowest = 0; for (let page = 0; page * 50 < size; page++) { const t = performance.now(), { contacts, total } = await good(`/targets?list_id=${list}&page=${page}&limit=50`); slowest = Math.max(slowest, performance.now() - t); assert.equal(total, size); for (const x of contacts) seen.add(x.id); }
    assert.equal(seen.size, size, "looking through all pages shows everyone once");
    const file = performance.now(), rows = Papa.parse((await ask(`/lists/${list}/export-csv`)).text, { header: true, skipEmptyLines: true }).data; assert.equal(rows.length, size); assert.equal(new Set(rows.map(r => r.sales_nav_url)).size, size); const exported = performance.now() - file;
    const html = performance.now(), page = await fetch(`${base}/lists/${list}`, { headers: { cookie } }); assert.equal(page.status, 200); const bytes = (await page.text()).length;
    console.log(`ok ${size}: import with a killed server ${(imported / 1000).toFixed(1)} s, slowest page of 50 ${slowest.toFixed(0)} ms, export ${exported.toFixed(0)} ms, list page ${(performance.now() - html).toFixed(0)} ms and ${(bytes / 1e6).toFixed(1)} MB`);
  }
  const ids = db.prepare("SELECT target_id id FROM list_targets WHERE list_id = 'list-1000' LIMIT 101").all(), look = contacts => ask("/lists/list-1000/enrichment", { action: "preview", contacts });
  assert.equal((await look(ids.slice(0, 100))).status, 200); assert.equal((await look(ids)).status, 400); assert.equal(db.prepare("SELECT count(*) n FROM enrichment_jobs").get().n, 0); console.log("ok one lookup takes 100 contacts and refuses 101");
  db.close(); console.log("PASS capacity with 1,000 and 2,000 leads");
} catch (error) { console.error(log.replaceAll(secret, "[redacted]")); throw error; } finally { await stop("SIGKILL"); await rm(tmp, { recursive: true, force: true }); }
