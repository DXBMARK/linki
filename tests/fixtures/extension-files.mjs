// The packages of the extension as folders, the way a person gets them after opening the ZIP file.
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { packExtension } from "../../lib/extension-package.ts";

/** The files of a ZIP without compression. Reads the index at the end, as every unpacker does. */
export function unzip(bytes) {
  const files = {}, end = bytes.lastIndexOf("PK\x05\x06", undefined, "latin1");
  for (let i = 0, at = bytes.readUInt32LE(end + 16); i < bytes.readUInt16LE(end + 10); i++) {
    const size = bytes.readUInt32LE(at + 24), long = bytes.readUInt16LE(at + 28), name = bytes.toString("utf8", at + 46, at + 46 + long), head = bytes.readUInt32LE(at + 42);
    const start = head + 30 + bytes.readUInt16LE(head + 26) + bytes.readUInt16LE(head + 28);
    files[name] = bytes.subarray(start, start + size); at += 46 + long + bytes.readUInt16LE(at + 30) + bytes.readUInt16LE(at + 32);
  }
  return files;
}
const save = files => {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), "linki-extension-")));
  for (const [name, content] of Object.entries(files)) { mkdirSync(dirname(join(folder, name)), { recursive: true }); writeFileSync(join(folder, name), content); }
  return folder;
};
/** The full extension: from these bytes, or packed for one host, or for any address when the host is null. `version` pretends to be another one. */
export function fullExtension(from, version) {
  const files = unzip(Buffer.isBuffer(from) ? from : packExtension(from).bytes);
  if (version) files["manifest.json"] = JSON.stringify({ ...JSON.parse(files["manifest.json"]), version });
  return save(files);
}
/** The companion as scripts/package-extension.py packs it: its own manifest and address with the shared panel. */
export function companionExtension(host) {
  const at = path => fileURLToPath(new URL(`../../${path}`, import.meta.url)), files = {};
  for (const name of ["popup.html", "popup.js", "icons/16.png", "icons/32.png", "icons/48.png", "icons/128.png"]) files[name] = readFileSync(at(`extension/${name}`));
  files["address.js"] = readFileSync(at("extension-companion/address.js"));
  const key = readFileSync(at("extension-companion/identity.pub.pem"), "utf8").trim().split("\n").slice(1, -1).join("");
  files["manifest.json"] = JSON.stringify({ ...JSON.parse(readFileSync(at("extension-companion/manifest.json"))), key, host_permissions: [`https://${host}/*`] });
  return save(files);
}
/** Chrome derives the identity from the key in the manifest, so it is the same wherever the folder lies. */
export const idOf = folder => [...createHash("sha256").update(Buffer.from(JSON.parse(readFileSync(join(folder, "manifest.json"))).key, "base64")).digest("hex").slice(0, 32)].map(c => String.fromCharCode(97 + parseInt(c, 16))).join("");
