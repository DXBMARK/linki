// The package for the Chrome Web Store: the same source gives the same file, and it asks for nothing beyond what it uses.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
const root = fileURLToPath(new URL("../", import.meta.url)), read = path => readFileSync(join(root, "extension", path), "utf8");

test("packing twice gives the same bytes and a matching checksum", () => {
  const folders = [1, 2].map(() => mkdtempSync(join(tmpdir(), "linki-extension-package-")));
  try {
    const name = `linki-extension-${JSON.parse(read("manifest.json")).version}.zip`;
    const [one, two] = folders.map(folder => { execFileSync("python3", [join(root, "scripts/package-extension.py"), folder]); return [readFileSync(join(folder, name)), readFileSync(join(folder, name + ".sha256"), "utf8")]; });
    assert.ok(one[0].equals(two[0])); assert.equal(one[1], two[1]); assert.match(one[1], /^[0-9a-f]{64} {2}linki-extension-/);
  } finally { for (const folder of folders) rmSync(folder, { recursive: true, force: true }); }
});
test("permissions stay narrow and every file it names exists", () => {
  const manifest = JSON.parse(read("manifest.json"));
  assert.deepEqual([manifest.permissions, manifest.host_permissions], [["scripting", "storage"], ["https://www.linkedin.com/*"]]);
  for (const [size, path] of Object.entries(manifest.icons)) { const png = readFileSync(join(root, "extension", path)); assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [Number(size), Number(size)]); }
  assert.ok(read(manifest.options_ui.page));
});
test("no remote code, cookies, or connections of its own", () => {
  for (const file of ["background.js", "linki.js", "welcome.js"]) assert.doesNotMatch(read(file), /\beval\(|new Function|importScripts|\bfetch\(|XMLHttpRequest|WebSocket|sendBeacon|chrome\.cookies|document\.cookie/, file);
  assert.doesNotMatch(read("welcome.html"), /(src|href)="https?:|\son\w+=/);
});
test("the agreement is checked before any LinkedIn tab opens", () => {
  const code = read("background.js"); assert.ok(code.indexOf("if (!await agreed())") > 0 && code.indexOf("if (!await agreed())") < code.indexOf("await inTab(request"));
});
