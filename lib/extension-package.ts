// Packs the extension for the address of this Linki, so that no installation needs a package made by hand.
// The same bytes as scripts/package-extension.py --host: tests/extension-package.test.mjs compares both.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { crc32 } from "node:zlib";

const LABEL = "[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?";
const HOST = new RegExp(`^(?=.{1,253}$)(?:${LABEL}\\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$`);
const FILES = ["address.js", "background.js", "icons/128.png", "icons/16.png", "icons/32.png", "icons/48.png", "linki.js", "manifest.json", "popup.html", "popup.js", "welcome.html", "welcome.js"];
const folder = () => path.join(process.cwd(), "extension");

interface Manifest { version: string; host_permissions: string[]; optional_host_permissions?: string[]; content_scripts?: object[]; [key: string]: unknown }
/** With the public half of the identity after the version: Chrome knows a newer package by it. There is no private half to keep. */
const source = (): Manifest => {
  const { manifest_version, name, version, ...rest } = JSON.parse(readFileSync(path.join(folder(), "manifest.json"), "utf8")) as Manifest;
  const key = readFileSync(path.join(folder(), "identity.pub.pem"), "utf8").trim().split("\n").slice(1, -1).join("");
  return { manifest_version, name, version, key, ...rest };
};
/** The version this Linki hands out. */
export const packedVersion = () => source().version;

/** The host of this Linki when an extension can be made for it: a full name over HTTPS. Read from the settings, never from a request. */
export function extensionHost(publicUrl = process.env.NEXTAUTH_URL): string | null {
  try {
    const url = new URL(publicUrl ?? "");
    return url.protocol === "https:" && !url.port && HOST.test(url.hostname) && !/(?:^|\.)linkedin\.com$/.test(url.hostname) ? url.hostname : null;
  } catch { return null; }
}

/** The ZIP for one host, or without a host the one that asks for the address. */
export function packExtension(host: string | null): { file: string; bytes: Buffer; sha256: string } {
  if (host !== null && !HOST.test(host)) throw new Error("Not a full host name.");
  const manifest = source();
  if (host) {
    const page = `https://${host}/leadops/linki`;
    manifest.host_permissions = [...manifest.host_permissions, `https://${host}/*`];
    delete manifest.optional_host_permissions;
    manifest.content_scripts = [{ matches: [page, `${page}?*`, `${page}/*`], js: ["linki.js"], run_at: "document_start" }];
  }
  const bytes = zip(FILES.map(name => [name, name === "manifest.json" ? Buffer.from(JSON.stringify(manifest, null, 2) + "\n") : readFileSync(path.join(folder(), name))]));
  return { file: `linki-extension-${manifest.version}${host ? `-${host}` : ""}.zip`, bytes, sha256: createHash("sha256").update(bytes).digest("hex") };
}

/** A plain ZIP without compression. Every entry has the same date and ordinary file rights, so the same source gives the same bytes. */
function zip(entries: [string, Buffer][]): Buffer {
  const parts: Buffer[] = [], index: Buffer[] = [];
  let offset = 0;
  for (const [name, content] of entries) {
    const about = Buffer.alloc(26);
    about.writeUInt16LE(20, 0); // needs version 2.0; no flags, no compression, midnight
    about.writeUInt16LE(0x21, 8); // 1 January 1980
    about.writeUInt32LE(crc32(content), 10); about.writeUInt32LE(content.length, 14); about.writeUInt32LE(content.length, 18);
    about.writeUInt16LE(Buffer.byteLength(name), 22);
    parts.push(Buffer.from("PK\x03\x04", "latin1"), about, Buffer.from(name), content);
    const made = Buffer.alloc(2), rest = Buffer.alloc(14);
    made.writeUInt16LE((3 << 8) | 20, 0); // made on Unix
    rest.writeUInt32LE((0o100644 << 16) >>> 0, 6); rest.writeUInt32LE(offset, 10);
    index.push(Buffer.from("PK\x01\x02", "latin1"), made, about, rest, Buffer.from(name));
    offset += 30 + Buffer.byteLength(name) + content.length;
  }
  const directory = Buffer.concat(index), end = Buffer.alloc(22);
  end.write("PK\x05\x06", "latin1"); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, directory, end]);
}
