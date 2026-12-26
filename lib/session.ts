import Database from "better-sqlite3";
import path from "node:path";

// Whether a sign-in still counts. The cookie alone says only that somebody signed in once: it knows nothing of an account
// that was removed, or of a password that was replaced because somebody else knew it.
// Its own read-only connection, because the gate (proxy.ts) runs apart from the pages and must not set up the database.
let db: Database.Database | undefined;
const open = () => db ??= new Database(process.env.LINKI_DB_PATH || path.join(process.cwd(), "linki.db"), { readonly: true, fileMustExist: true });

/** `v` is the account's session number at sign-in. A cookie from before there were numbers belongs to the first one. */
export function sessionIsCurrent(token: { sub?: unknown; v?: unknown } | null | undefined): boolean {
  if (typeof token?.sub !== "string" || !token.sub) return false;
  try {
    const user = open().prepare("SELECT session_version v FROM users WHERE id = ?").get(token.sub) as { v: number } | undefined;
    return user !== undefined && user.v === (typeof token.v === "number" ? token.v : 1);
  } catch { db = undefined; return false; }
}
