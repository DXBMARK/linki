import type DatabaseType from "better-sqlite3";
import type { LinkedInStats } from "@/lib/linkedin/li-stats";

export interface BrowserStats extends LinkedInStats { profile: string; confirmed: boolean }

const PROFILE = /^[\p{L}\p{N}_-]{3,100}$/u;
const count = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 0 && (value as number) <= 100_000_000;

/** Checks what the browser extension read. Null when it is not a profile name and three counters. */
export function readBrowserStats(body: unknown): BrowserStats | null {
  if (!body || typeof body !== "object") return null;
  const { profile, connections, pending, profile_views, confirmed = false } = body as Record<string, unknown>;
  if (typeof profile !== "string" || !PROFILE.test(profile) || typeof confirmed !== "boolean") return null;
  if (!count(connections) || !count(pending) || !count(profile_views)) return null;
  return { profile: profile.toLowerCase(), connections, pending, profile_views, confirmed };
}

/** Stores the counters only when they come from this account's own LinkedIn profile.
 *  The first time, a person has to confirm which profile that is. */
export function saveBrowserStats(db: DatabaseType.Database, accountId: string, read: BrowserStats): "missing" | "confirm" | "other" | "saved" {
  return db.transaction(() => {
    const account = db.prepare("SELECT li_profile FROM accounts WHERE id = ?").get(accountId) as { li_profile: string | null } | undefined;
    if (!account) return "missing";
    if (account.li_profile ? account.li_profile !== read.profile
      : db.prepare("SELECT 1 FROM accounts WHERE li_profile = ?").get(read.profile)) return "other";
    if (!account.li_profile && !read.confirmed) return "confirm";
    db.prepare(
      `UPDATE accounts SET li_profile = ?, li_connections = ?, li_pending = ?, li_profile_views = ?, li_stats_synced_at = datetime('now') WHERE id = ?`
    ).run(read.profile, read.connections, read.pending, read.profile_views, accountId);
    return "saved";
  })();
}
