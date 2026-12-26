// The packages: the same source gives the same file, and each asks for nothing beyond what it uses.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, createPublicKey } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, matchesGlob } from "node:path";
import { fileURLToPath } from "node:url";
import { extensionHost, packExtension } from "../lib/extension-package.ts";
import { unzip } from "./fixtures/extension-files.mjs";

const root = fileURLToPath(new URL("../", import.meta.url)), read = path => readFileSync(join(root, "extension", path), "utf8");
const full = JSON.parse(read("manifest.json")), companion = JSON.parse(readFileSync(join(root, "extension-companion/manifest.json"), "utf8"));
const scriptAt = join(root, "scripts/package-extension.py"), pack = (folder, ...more) => execFileSync("python3", [scriptAt, folder, ...more], { stdio: ["ignore", "pipe", "pipe"] });
const inFolder = work => { const folder = mkdtempSync(join(tmpdir(), "linki-extension-package-")); try { return work(folder); } finally { rmSync(folder, { recursive: true, force: true }); } };
const manifestIn = bytes => JSON.parse(unzip(bytes)["manifest.json"]), HOST = "linki.example.com";

test("packing twice gives the same bytes and matching checksums", () => inFolder(one => inFolder(two => {
  for (const folder of [one, two]) { pack(folder); pack(folder, "--host", HOST); }
  const names = readdirSync(one).sort(); assert.deepEqual(names, readdirSync(two).sort());
  assert.deepEqual(names.filter(name => name.endsWith(".zip")), [`linki-companion-${full.version}-${HOST}.zip`, `linki-extension-${full.version}-${HOST}.zip`, `linki-extension-${full.version}.zip`]);
  for (const name of names) assert.ok(readFileSync(join(one, name)).equals(readFileSync(join(two, name))), name);
  for (const name of names.filter(name => name.endsWith(".zip"))) assert.equal(readFileSync(join(one, name + ".sha256"), "utf8"), `${createHash("sha256").update(readFileSync(join(one, name))).digest("hex")}  ${name}\n`);
  // Stored without compression, so the text of every file in the package can be searched.
  assert.doesNotMatch(readFileSync(join(one, `linki-companion-${full.version}-${HOST}.zip`), "latin1"), /www\.linkedin\.com|scripting|content_scripts"/);
  // Linki packs the same file by itself.
  for (const host of [HOST, null]) { const own = packExtension(host); assert.ok(own.bytes.equals(readFileSync(join(one, own.file))), own.file); assert.ok(readFileSync(join(one, own.file + ".sha256"), "utf8").startsWith(own.sha256)); }
})));
test("the package for any address names no address, and Chrome asks for one", () => {
  const { bytes } = packExtension(null), manifest = manifestIn(bytes);
  assert.deepEqual([manifest.host_permissions, manifest.optional_host_permissions, manifest.content_scripts], [["https://www.linkedin.com/*"], ["https://*/*"], undefined]);
  assert.doesNotMatch(bytes.toString("latin1"), /dxbmark|openenrich|staging/i);
});
test("a package for one organisation allows its own host and nothing wider", () => inFolder(folder => {
  pack(folder, "--host", HOST);
  for (const [name, wanted] of [["linki-extension", ["https://www.linkedin.com/*", `https://${HOST}/*`]], ["linki-companion", [`https://${HOST}/*`]]]) {
    const bytes = readFileSync(join(folder, `${name}-${full.version}-${HOST}.zip`)), manifest = manifestIn(bytes);
    assert.deepEqual([manifest.host_permissions, manifest.optional_host_permissions], [wanted, undefined]); assert.doesNotMatch(bytes.toString("latin1"), /dxbmark|openenrich|staging/i);
    assert.deepEqual(manifest.content_scripts?.[0].matches, name === "linki-companion" ? undefined : ["", "?*", "/*"].map(end => `https://${HOST}/leadops/linki${end}`));
  }
  const refused = ["*.example.com", "*", "example", "linki.example.com:8443", "https://linki.example.com", "linki.example.com/x", "10.0.0.1", "www.linkedin.com", "LINKI.example.com", "linki..com", "a.example.com b", "x.example.com\n", ""];
  for (const host of refused) assert.throws(() => pack(folder, "--host", host), host);
  for (const host of refused.filter(host => host !== "www.linkedin.com")) assert.throws(() => packExtension(host), host);
}));
test("the address of the download comes from the settings of this Linki", () => {
  assert.equal(extensionHost("https://linki.example.com/leadops/linki/api/auth"), HOST); assert.equal(extensionHost("https://crm.customer.co.uk/leadops/linki/api/auth"), "crm.customer.co.uk");
  for (const url of ["http://127.0.0.1:3000/leadops/linki/api/auth", "http://linki.example.com/x", "https://10.0.0.1/x", "https://localhost/x", "https://linki.example.com:8443/x", "https://www.linkedin.com/x", "", "nonsense"]) assert.equal(extensionHost(url), null, url);
});
test("everything a package needs is in the repository and reaches the image", { skip: !existsSync(join(root, ".git")) && "no repository here" }, () => {
  const kept = execFileSync("git", ["ls-files", "extension", "extension-companion"], { cwd: root, encoding: "utf8" }).trim().split("\n"), onDisk = ["extension", "extension-companion"].flatMap(folder => readdirSync(join(root, folder), { recursive: true, withFileTypes: true }).filter(f => f.isFile() && f.name !== ".DS_Store").map(f => join(f.parentPath, f.name).slice(root.length)));
  assert.deepEqual(onDisk.sort(), kept.sort(), "Git leaves none of them out");
  const left = readFileSync(join(root, ".dockerignore"), "utf8").split("\n").filter(line => line && !/^[#!]/.test(line)).map(line => line.replace(/^\*\*\//, "")); for (const file of kept) for (const pattern of left) assert.ok(!matchesGlob(file, pattern) && !matchesGlob(file.split("/").at(-1), pattern), `${file} is left out of the image by ${pattern}`);
});
test("permissions stay narrow and every file it names exists", () => {
  assert.deepEqual([full.permissions, full.host_permissions, full.optional_host_permissions], [["scripting", "storage"], ["https://www.linkedin.com/*"], ["https://*/*"]]);
  assert.deepEqual([companion.permissions, companion.host_permissions, companion.content_scripts, companion.background, companion.options_ui, companion.optional_host_permissions], [undefined, [], undefined, undefined, undefined, undefined]);
  assert.equal(companion.version, full.version); for (const manifest of [full, companion]) assert.equal(manifest.key, undefined, "the identity stands in its own file");
  const [mine, its] = ["extension", "extension-companion"].map(folder => readFileSync(join(root, folder, "identity.pub"), "utf8")); assert.notEqual(mine, its, "two extensions, two identities");
  for (const pem of [mine, its]) assert.equal(createPublicKey(pem).asymmetricKeyType, "rsa"); assert.equal(manifestIn(packExtension(null).bytes).key, createPublicKey(mine).export({ type: "spki", format: "der" }).toString("base64"));
  assert.notEqual(companion.name, full.name);
  for (const [size, path] of Object.entries(full.icons)) { const png = readFileSync(join(root, "extension", path)); assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [Number(size), Number(size)]); }
  assert.ok(read(full.options_ui.page) && read(full.action.default_popup));
});
test("no remote code or cookies, and one connection: the panel asks Linki", () => {
  const never = /\beval\(|new Function|importScripts|XMLHttpRequest|WebSocket|sendBeacon|chrome\.cookies|document\.cookie|innerHTML/;
  for (const file of ["address.js", "background.js", "linki.js", "welcome.js"]) assert.doesNotMatch(read(file), new RegExp(`${never.source}|\\bfetch\\(`), file);
  assert.doesNotMatch(read("popup.js"), never);
  assert.deepEqual(read("popup.js").match(/\bfetch\([^,]+,/g), ["fetch(`${LINKI}/api/panel`,"]);
  for (const page of ["welcome.html", "popup.html"]) assert.doesNotMatch(read(page), /src="https?:|<link|\son\w+=/, page);
});
test("the agreement is checked before any LinkedIn tab opens", () => {
  const code = read("background.js"); assert.ok(code.indexOf("if (!await agreed())") > 0 && code.indexOf("if (!await agreed())") < code.indexOf("await inTab(request"));
});
