// The packages: the same source gives the same file, and each asks for nothing beyond what it uses.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
const root = fileURLToPath(new URL("../", import.meta.url)), read = path => readFileSync(join(root, "extension", path), "utf8");
const full = JSON.parse(read("manifest.json")), companion = JSON.parse(readFileSync(join(root, "extension-companion/manifest.json"), "utf8"));
const LINKI = "https://openenrich-staging.dxbmark.com/*";

test("packing twice gives the same bytes and matching checksums", () => {
  const folders = [1, 2].map(() => mkdtempSync(join(tmpdir(), "linki-extension-package-")));
  try {
    for (const folder of folders) execFileSync("python3", [join(root, "scripts/package-extension.py"), folder]);
    for (const name of [`linki-extension-${full.version}.zip`, `linki-companion-${companion.version}.zip`]) {
      const [one, two] = folders.map(folder => [readFileSync(join(folder, name)), readFileSync(join(folder, name + ".sha256"), "utf8")]);
      assert.ok(one[0].equals(two[0])); assert.equal(one[1], two[1]); assert.match(one[1], /^[0-9a-f]{64} {2}linki-/);
      // Stored without compression, so the text of every file in the package can be searched.
      if (name.includes("companion")) assert.doesNotMatch(one[0].toString("latin1"), /www\.linkedin\.com|scripting|content_scripts"/);
    }
  } finally { for (const folder of folders) rmSync(folder, { recursive: true, force: true }); }
});
test("a package for one organisation allows its own host and nothing wider", () => {
  const folder = mkdtempSync(join(tmpdir(), "linki-extension-host-")), pack = host => execFileSync("python3", [join(root, "scripts/package-extension.py"), folder, "--host", host], { stdio: ["ignore", "pipe", "pipe"] });
  try {
    pack("linki.example.com");
    for (const [name, wanted] of [["linki-extension", ["https://www.linkedin.com/*", "https://linki.example.com/*"]], ["linki-companion", ["https://linki.example.com/*"]]]) {
      const text = readFileSync(join(folder, `${name}-${full.version}-linki.example.com.zip`)).toString("latin1"), start = text.indexOf('{\n  "manifest_version"'), manifest = JSON.parse(text.slice(start, text.indexOf("\n}\n", start) + 2));
      assert.deepEqual(manifest.host_permissions, wanted); assert.doesNotMatch(text, /dxbmark/, "the internal host is gone");
      if (name === "linki-companion") assert.equal(text.split("www.linkedin.com").length, 1, "no LinkedIn address");
      else assert.deepEqual(manifest.content_scripts[0].matches, ["", "?*", "/*"].map(end => "https://linki.example.com/leadops/linki" + end));
    }
    for (const host of ["*.example.com", "*", "example", "linki.example.com:8443", "https://linki.example.com", "linki.example.com/x", "10.0.0.1", "www.linkedin.com", "LINKI.example.com", "linki..com", "a.example.com b", ""]) assert.throws(() => pack(host), host);
  } finally { rmSync(folder, { recursive: true, force: true }); }
});
test("permissions stay narrow and every file it names exists", () => {
  assert.deepEqual([full.permissions, full.host_permissions], [["scripting", "storage"], ["https://www.linkedin.com/*", LINKI]]);
  assert.deepEqual([companion.permissions, companion.host_permissions, companion.content_scripts, companion.background, companion.options_ui], [undefined, [LINKI], undefined, undefined, undefined]);
  assert.equal(companion.version, full.version);
  for (const [size, path] of Object.entries(full.icons)) { const png = readFileSync(join(root, "extension", path)); assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [Number(size), Number(size)]); }
  assert.ok(read(full.options_ui.page) && read(full.action.default_popup));
});
test("no remote code or cookies, and one connection: the panel asks Linki", () => {
  const never = /\beval\(|new Function|importScripts|XMLHttpRequest|WebSocket|sendBeacon|chrome\.cookies|document\.cookie|innerHTML/;
  for (const file of ["background.js", "linki.js", "welcome.js"]) assert.doesNotMatch(read(file), new RegExp(`${never.source}|\\bfetch\\(`), file);
  assert.doesNotMatch(read("popup.js"), never);
  assert.deepEqual(read("popup.js").match(/\bfetch\([^,]+,/g), ["fetch(`${LINKI}/api/panel`,"]);
  for (const page of ["welcome.html", "popup.html"]) assert.doesNotMatch(read(page), /src="https?:|<link|\son\w+=/, page);
});
test("the agreement is checked before any LinkedIn tab opens", () => {
  const code = read("background.js"); assert.ok(code.indexOf("if (!await agreed())") > 0 && code.indexOf("if (!await agreed())") < code.indexOf("await inTab(request"));
});
