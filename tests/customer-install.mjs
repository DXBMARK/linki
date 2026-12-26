// The customer's own server from nothing: install, first owner, sign-in, forgotten password, ended sign-ins, restart, backup and upgrade.
// usage: node tests/customer-install.mjs IMAGE [OLDER_IMAGE]      Needs Docker. Everything it makes has its own name and is removed again.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const [image, older] = process.argv.slice(2); assert.ok(image, "say which image");
const dir = mkdtempSync(join(tmpdir(), "linki-customer-")), project = `linki-customer-${process.pid}`;
const port = await new Promise(done => { const s = createServer().listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => done(port)); }); });
cpSync(fileURLToPath(new URL("../integrations/customer-install", import.meta.url)), dir, { recursive: true });
const env = { ...process.env, LINKI_PROJECT: project, LINKI_PORT: String(port) }, site = `http://127.0.0.1:${port}`, base = `${site}/leadops/linki`;
const kit = (...args) => { const r = spawnSync("./linki.sh", args, { cwd: dir, env, encoding: "utf8", timeout: 240_000 }); return { ok: r.status === 0, text: r.stdout + r.stderr }; };
const compose = (...args) => execFileSync("docker", ["compose", ...args], { cwd: dir, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
const inside = code => compose("exec", "-T", "linki", "node", "-e", `const D=require("better-sqlite3"),d=new D("/data/linki.db");${code}`).trim();
const code = text => { const found = new RegExp(`${base}/login#setup=([A-Za-z0-9_-]{43})`).exec(text); assert.ok(found, "no link in: " + text.replace(/setup=\S+/g, "setup=…")); return found[1]; };
const started = Date.now(), pass = what => console.log(`PASS ${String(Math.round((Date.now() - started) / 1000)).padStart(3)}s  ${what}`);

/** A browser, as far as signing in goes. */
class Browser {
  jar = new Map();
  async go(path, init = {}) {
    // The server closes a connection when it starts again, so none is kept.
    const res = await fetch(base + path, { redirect: "manual", ...init, headers: { connection: "close", cookie: [...this.jar].map(c => c.join("=")).join("; "), ...init.headers } });
    for (const line of res.headers.getSetCookie()) { const [, name, value] = /^([^=]+)=([^;]*)/.exec(line); if (value && !/;\s*(Max-Age=0|Expires=[^;]*1970)/i.test(line)) this.jar.set(name, value); else this.jar.delete(name); }
    return res;
  }
  json = (path, method, body) => this.go(path, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  form = async (path, fields) => this.go(path, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ csrfToken: (await (await this.go("/api/auth/csrf")).json()).csrfToken, json: "true", ...fields }) });
  async signIn(email, password) {
    const res = await this.form("/api/auth/callback/credentials", { email, password }), page = await this.go("/api/settings/people");
    this.last = `sign-in ${res.status} to ${(await res.text()).replace(/^.*"url":"([^"]*).*$/s, "$1")}, then ${page.status}, cookies: ${[...this.jar.keys()].join(" ")}`; return page.status === 200;
  }
  signOut = () => this.form("/api/auth/signout", {});
  inside = async () => (await this.go("/api/settings/people")).status === 200;
}
const setUp = (email, password, inviteCode) => new Browser().json("/api/auth/signup", "POST", { email, password, inviteCode });
const owner = "Office@customer.example.com", words = ["the first long password", "the second long password", "the third long password"];

try {
  assert.ok(!kit("install", "http://linki.example.com", image).ok, "an address without HTTPS is refused"); assert.ok(!kit("install", site + "/x", image).ok); assert.ok(!readdirSync(dir).includes(".env"));
  const first = kit("install", site, older ?? image); assert.ok(first.ok, first.text); const link = code(first.text); assert.match(first.text, /"accounts":0,"administrators":0/);
  assert.equal(statSync(join(dir, ".env")).mode & 0o777, 0o600); assert.ok(!readFileSync(join(dir, ".env"), "utf8").includes(link)); pass("a new installation starts, is empty and prints one owner link");

  const names = JSON.parse(execFileSync("docker", ["inspect", "-f", "{{json .Config.Env}}", compose("ps", "-q", "linki").trim()], { encoding: "utf8" })).map(e => e.split("=")[0]);
  for (const name of ["AUTH_PASSWORD", "LINKI_LINKEDIN_CLIENT_SECRET", "LINKI_OPENENRICH_TOKEN", "LINKI_EVALUATION_OWNER_ID", "INTERNAL_API_SECRET"]) assert.ok(!names.includes(name), name);
  assert.equal(compose("exec", "-T", "linki", "sh", "-c", "grep -rlE 'internal\\.invalid|openenrich-staging|ne009' /work/source --include='*' --exclude-dir=node_modules --exclude-dir=cache 2>/dev/null || true").trim(), "", "nothing of our own staging server is in the image");
  pass("no key, invite code or address of our own server came along");

  const visitor = new Browser(); assert.equal((await visitor.go("")).status, 307); assert.equal((await visitor.go("/api/targets")).status, 401); assert.doesNotMatch(await (await visitor.go("/login")).text(), /Sign up/);
  assert.equal((await setUp(owner, words[0], "x".repeat(43))).status, 403); assert.equal((await setUp(owner, "too short", link)).status, 400);
  assert.equal((await setUp(owner, words[0], link)).status, 201); assert.equal((await setUp("second@customer.example.com", words[0], link)).status, 403, "the link works once");
  const [desk, phone] = [new Browser(), new Browser()]; assert.equal(await desk.signIn(owner, "not the password"), false); assert.equal(await desk.signIn(owner, words[0]), true); assert.equal(await phone.signIn(owner.toLowerCase(), words[0]), true, phone.last);
  assert.deepEqual((await (await desk.go("/api/settings/people")).json()).people.map(p => [p.email, p.role, p.you]), [[owner.toLowerCase(), "owner", true]]); pass("the customer is the only account: Owner, full access, own address and password");
  for (let i = 0; i < 20; i++) { const b = new Browser(); assert.equal(await b.signIn(owner, words[0]), true, `sign-in ${i + 1} of 20: ${b.last}`); } assert.doesNotMatch(compose("logs", "linki"), /\[session\]/, "the accounts could always be read"); pass("twenty more sign-ins, one after the other");
  await desk.signOut(); assert.equal(await desk.inside(), false); assert.equal(await phone.inside(), true); assert.equal(await desk.signIn(owner, words[0]), true); pass("signing out and in again");

  const list = await (await desk.json("/api/lists", "POST", { name: "Kept list" })).json(); assert.ok(list.id);
  const stolen = new Browser(); stolen.jar = new Map(phone.jar);
  assert.equal((await desk.json("/api/auth/change-password", "POST", { currentPassword: words[0], newPassword: words[1] })).status, 200);
  for (const b of [phone, stolen, desk]) assert.equal(await b.inside(), false, "every sign-in ended"); assert.equal((await phone.go("/lists")).status, 307); assert.deepEqual(await (await phone.go("/api/auth/session")).json(), {});
  assert.equal(await desk.signIn(owner, words[0]), false); assert.equal(await desk.signIn(owner, words[1]), true); pass("a changed password ends every other sign-in at once");

  const late = code(kit("owner-link").text); inside("d.prepare(\"UPDATE account_links SET expires_at = datetime('now', '-1 minute') WHERE used_at IS NULL\").run()"); assert.equal((await setUp(owner, words[2], late)).status, 403);
  const replaced = code(kit("owner-link").text), forgotten = code(kit("owner-link").text); assert.equal((await setUp(owner, words[2], replaced)).status, 403, "a newer link was made");
  const reset = await setUp(owner, words[2], forgotten); assert.equal((await reset.json()).result, "password_changed"); assert.equal(await desk.inside(), false); assert.equal(await desk.signIn(owner, words[2]), true); pass("a forgotten password is replaced; expired, replaced and used links are refused");

  compose("restart", "linki"); for (let i = 0; i < 60 && !await desk.inside().catch(() => false); i++) await new Promise(r => setTimeout(r, 1000));
  assert.equal(await desk.inside(), true, "still signed in after a restart"); const kept = async () => (await (await desk.go("/api/lists")).json()).map(l => l.name); assert.deepEqual(await kept(), ["Kept list"]); pass("a restart keeps the account, the sign-in and the data");

  assert.ok(!kit("install", site, image).ok, "it does not install over itself"); renameSync(join(dir, ".env"), join(dir, "aside")); const lost = kit("install", site, image); assert.ok(!lost.ok); assert.match(lost.text, /already data of a Linki/); renameSync(join(dir, "aside"), join(dir, ".env"));
  const broken = kit("upgrade", "linki-no-such-image:1"); assert.ok(!broken.ok); assert.match(broken.text, /old one is back/); assert.deepEqual(await kept(), ["Kept list"]); pass("a version that does not start is taken back by itself");
  const up = kit("upgrade", image); assert.ok(up.ok, up.text); assert.equal(await desk.inside(), true); assert.deepEqual(await kept(), ["Kept list"]);
  // The extension comes with the installation. This one has a test address without HTTPS, so it hands out the version that asks for the address.
  assert.equal((await new Browser().go("/api/extension/download")).status, 401); const offer = await (await desk.go("/api/extension")).json(), packed = await desk.go("/api/extension/download"), zip = Buffer.from(await packed.arrayBuffer());
  assert.deepEqual([offer.host, packed.status, packed.headers.get("content-disposition"), createHash("sha256").update(zip).digest("hex")], [null, 200, `attachment; filename="linki-extension-${offer.latest}.zip"`, offer.sha256]); assert.ok(!/dxbmark/i.test(zip.toString("latin1")), "no address of ours travels"); pass("the browser extension is handed out to signed-in people");
  assert.equal(inside("console.log(JSON.stringify(d.prepare('SELECT email, role FROM users').all()))"), JSON.stringify([{ email: owner.toLowerCase(), role: "owner" }])); pass("an upgrade keeps the customer's data and brings no account back");

  const saved = readdirSync(join(dir, "backups")).filter(f => f.endsWith(".tar.gz")).sort(); assert.ok(saved.length >= 2); const copy = `${project}_copy`;
  execFileSync("docker", ["volume", "create", copy]); execFileSync("docker", ["run", "--rm", "-i", "--network", "none", "--user", "0", "--entrypoint", "tar", "-v", `${copy}:/data`, image, "-C", "/data", "-xzpf", "-"], { input: readFileSync(join(dir, "backups", saved.at(-1))) });
  assert.equal(execFileSync("docker", ["run", "--rm", "--network", "none", "-v", `${copy}:/data`, image, "node", "-e", "const D=require('better-sqlite3'),d=new D('/data/linki.db');console.log(d.pragma('integrity_check',{simple:true}),d.prepare('SELECT count(*) n FROM users').get().n,d.prepare('SELECT count(*) n FROM lists').get().n)"], { encoding: "utf8" }).trim(), "ok 1 1"); pass("the backup can be put back");
} catch (err) { try { console.log(compose("logs", "--tail", "40", "linki")); } catch { /* it never started */ } throw err; }
finally {
  // Only what this test itself made: its own project, its own copy, its own folder.
  spawnSync("docker", ["compose", "down", "-v", "--timeout", "5"], { cwd: dir, env }); spawnSync("docker", ["volume", "rm", `${project}_copy`]); rmSync(dir, { recursive: true, force: true });
}
console.log("CUSTOMER INSTALLATION: all steps passed");
