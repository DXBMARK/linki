import Database from "better-sqlite3";
import { closeSync, fstatSync, openSync, readSync, writeSync, existsSync, unlinkSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { encryptSecret, decryptSecret, isEncrypted } from "../lib/crypto.ts";

// The original file must be a consistent, offline SQLite backup with no WAL
// or journal sidecars. Never operate against a running application's database.
const fields = [
  ["accounts", "id", "cookies_json"],
  ["email_accounts", "id", "password"],
  ["email_accounts", "id", "imap_password"],
  ["integrations", "key", "api_key"],
];
export function rotateDatabaseCopy(source, destination, oldSecret, newSecret) {
  if (typeof oldSecret !== "string" || typeof newSecret !== "string" ||
      oldSecret.trim().length < 32 || newSecret.trim().length < 32 ||
      oldSecret === newSecret) throw new Error("distinct strong rotation keys required");
  const src = resolve(source), dst = resolve(destination);
  if (src === dst || !dst.endsWith(".db")) throw new Error("use a new .db destination");
  if (["-wal", "-shm", "-journal"].some(suffix => existsSync(src + suffix) || existsSync(dst + suffix)))
    throw new Error("offline backup without SQLite sidecars required");
  let created = false;
  try {
    const input = openSync(src, "r");
    try {
      if (!fstatSync(input).isFile()) throw new Error("regular backup file required");
      const output = openSync(dst, "wx", 0o600);
      created = true;
      try {
        const chunk = Buffer.alloc(1024 * 1024);
        let count;
        while ((count = readSync(input, chunk, 0, chunk.length, null)) > 0) {
          let written = 0;
          while (written < count) written += writeSync(output, chunk, written, count - written, null);
        }
      } finally { closeSync(output); }
    } finally { closeSync(input); }
    const db = new Database(dst, { fileMustExist: true });
    try {
      db.pragma("journal_mode = DELETE");
      db.pragma("secure_delete = ON");
      const counts = db.transaction(() => {
        const result = {};
        for (const [table, key, column] of fields) {
          const rows = db.prepare(`SELECT "${key}" AS id, "${column}" AS value FROM "${table}" WHERE "${column}" IS NOT NULL`).all();
          const update = db.prepare(`UPDATE "${table}" SET "${column}" = ? WHERE "${key}" = ?`);
          for (const row of rows) {
            if (typeof row.value !== "string" || !isEncrypted(row.value)) throw new Error("unmigrated secret");
            const plain = decryptSecret(row.value, oldSecret);
            const encrypted = encryptSecret(plain, newSecret);
            if (decryptSecret(encrypted, newSecret) !== plain) throw new Error("rotation verification failed");
            if (update.run(encrypted, row.id).changes !== 1) throw new Error("unexpected update count");
          }
          result[table + "." + column] = rows.length;
        }
        return result;
      })();
      db.exec("VACUUM");
      if (db.pragma("integrity_check", { simple: true }) !== "ok") throw new Error("rotated backup integrity failure");
      return counts;
    } finally { db.close(); }
  } catch (error) {
    if (created) for (const path of [dst, dst + "-wal", dst + "-shm", dst + "-journal"]) {
      try { unlinkSync(path); } catch { /* do not touch the original */ }
    }
    throw error;
  }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv.length !== 4) throw new Error("expected source and new destination");
    const counts = rotateDatabaseCopy(process.argv[2], process.argv[3], process.env.LINKI_OLD_SECRET, process.env.LINKI_NEW_SECRET);
    console.log(JSON.stringify({ status: "PASS", rotated: counts }));
  } catch {
    console.error("Rotation failed. No secret values logged; retain the original backup. Check the offline backup, schema, destination and keys.");
    process.exitCode = 1;
  }
}
