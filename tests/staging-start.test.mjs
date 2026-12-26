// The start of Linki on the staging server. A stand-in takes the place of Next.js, and the data is this test's own.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url)), Database = createRequire(import.meta.url)("better-sqlite3");
function start({ accounts = 1, running = 0, mode = 0o600, key = true, env = {} } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "linki-start-")), work = join(dir, "work"), data = join(dir, "data");
  mkdirSync(join(work, "node_modules/next/dist/bin"), { recursive: true }); mkdirSync(data);
  writeFileSync(join(work, "package.json"), "{}"); symlinkSync(join(root, "node_modules/better-sqlite3"), join(work, "node_modules/better-sqlite3"));
  writeFileSync(join(work, "node_modules/next/dist/bin/next"), 'console.log("NEXT",process.argv.slice(2).join(" "),process.env.LINKI_DB_PATH.endsWith("/data/linki.db"),process.env.NEXTAUTH_SECRET.length);process.exit(7)');
  if (key) writeFileSync(join(data, "ne009-private-owner.json"), JSON.stringify({ id: "00000000-0000-4000-8000-000000000001", secret: "a".repeat(64) }), { mode: 0o600 });
  const db = new Database(join(data, "linki.db")); db.exec("CREATE TABLE users (id TEXT); CREATE TABLE runs (status TEXT)");
  for (let i = 0; i < accounts; i++) db.prepare("INSERT INTO users VALUES (?)").run(String(i));
  for (let i = 0; i < running; i++) db.prepare("INSERT INTO runs VALUES ('running')").run();
  db.close(); chmodSync(join(data, "linki.db"), mode);
  const r = spawnSync(process.execPath, [join(root, "integrations/staging-ingress/native-start.cjs")], { encoding: "utf8", timeout: 20000, env: { PATH: process.env.PATH, LINKI_START_WORK: work, LINKI_START_DATA: data, NE009_INTERNAL_NATIVE_ONLY: "1", LINKI_DEPLOYMENT_PROFILE: "normal", LINKI_ENABLE_INTERNAL_API: "false", ...env } });
  rmSync(dir, { recursive: true, force: true }); return r;
}

test("Linki starts with several accounts and with campaigns running", () => {
  const r = start({ accounts: 3, running: 2 });
  assert.equal(r.status, 7, r.stderr); assert.match(r.stdout, /accounts 3, running campaigns 2/);
  assert.match(r.stdout, /NEXT start --hostname 0\.0\.0\.0 --port 3000 true 64/);
});
test("the wrong volume, an open database or other settings stop the start, and the key is never printed", () => {
  for (const [input, words] of [[{ accounts: 0 }, /no account/], [{ key: false }, /key file is missing/], [{ mode: 0o644 }, /database is not a private file/], [{ env: { LINKI_DEPLOYMENT_PROFILE: "data-only" } }, /another deployment/]]) {
    const r = start(input); assert.equal(r.status, 1); assert.match(r.stderr, words); assert.doesNotMatch(r.stdout + r.stderr, /NEXT|a{64}/);
  }
});
