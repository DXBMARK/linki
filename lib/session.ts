import Database from "better-sqlite3";
import path from "node:path";

// Whether a sign-in still counts. The cookie alone says only that somebody signed in once: it knows nothing of an account
// that was removed, or of a password that was replaced because somebody else knew it.
// Its own read-only connection, because the gate (proxy.ts) runs apart from the pages and must not set up the database.
let db: Database.Database | undefined;
const open = () => db ??= new Database(process.env.LINKI_DB_PATH || path.join(process.cwd(), "linki.db"), { readonly: true, fileMustExist: true });

type Token = { sub?: unknown; v?: unknown } | null | undefined;

/**
 * Whether the account still exists and has kept its password since. Null when the database gave no answer: nobody gets in then,
 * but it is no reason to throw a cookie away. `v` is the account's session number at sign-in. A cookie from before there were
 * numbers belongs to the first one.
 */
export function sessionState(token: Token): boolean | null {
  if (typeof token?.sub !== "string" || !token.sub) return false;
  try {
    const user = open().prepare("SELECT session_version v FROM users WHERE id = ?").get(token.sub) as { v: number } | undefined;
    return user !== undefined && user.v === (typeof token.v === "number" ? token.v : 1);
  } catch (err) {
    console.error("[session] The accounts could not be read:", err instanceof Error ? err.message : err);
    db = undefined;
    return null;
  }
}
export const sessionIsCurrent = (token: Token): boolean => sessionState(token) === true;
