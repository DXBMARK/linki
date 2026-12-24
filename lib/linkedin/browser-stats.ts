import type DatabaseType from "better-sqlite3";
import { randomUUID } from "node:crypto";
import type { LinkedInStats } from "@/lib/linkedin/li-stats";
import { appRevision } from "../release.ts";
import { profileName } from "./browser-leads.ts";

export interface BrowserStats extends LinkedInStats { profile: string; period: string | null }

const count = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 0 && (value as number) <= 100_000_000;

/** Checks what the browser extension read. Null unless one account was signed in from start to end and all three counters were seen. */
export function readBrowserStats(body: unknown): BrowserStats | null {
  if (!body || typeof body !== "object") return null;
  const { profile, profile_after, connections, pending, profile_views, period = null } = body as Record<string, unknown>;
  const name = profileName(profile);
  if (!name || name !== profileName(profile_after)) return null;
  if (!count(connections) || !count(pending) || !count(profile_views)) return null;
  if (period !== null && !(typeof period === "string" && /^Past \d{1,3} days$/.test(period))) return null;
  return { profile: name, connections, pending, profile_views, period };
}

/** Links an account to the LinkedIn profile a person confirmed. The link is not changed afterwards. */
export function bindProfile(db: DatabaseType.Database, accountId: string, profile: string): "missing" | "taken" | "other" | "bound" {
  return db.transaction(() => {
    const account = db.prepare("SELECT li_profile FROM accounts WHERE id = ?").get(accountId) as { li_profile: string | null } | undefined;
    if (!account) return "missing";
    if (account.li_profile) return account.li_profile === profile ? "bound" : "other";
    if (db.prepare("SELECT 1 FROM accounts WHERE li_profile = ?").get(profile)) return "taken";
    db.prepare("UPDATE accounts SET li_profile = ? WHERE id = ?").run(profile, accountId);
    return "bound";
  })();
}

/** Stores the counters only when they come from this account's own LinkedIn profile. */
export function saveBrowserStats(db: DatabaseType.Database, accountId: string, read: BrowserStats, by: { userId: string; extension: string | null }): "missing" | "unbound" | "other" | "saved" {
  return db.transaction(() => {
    const account = db.prepare("SELECT li_profile FROM accounts WHERE id = ?").get(accountId) as { li_profile: string | null } | undefined;
    if (!account) return "missing";
    if (!account.li_profile) return "unbound";
    if (account.li_profile !== read.profile) return "other";
    db.prepare(
      `UPDATE accounts SET li_connections = ?, li_pending = ?, li_profile_views = ?, li_views_period = ?, li_stats_source = 'browser', li_stats_synced_at = datetime('now') WHERE id = ?`
    ).run(read.connections, read.pending, read.profile_views, read.period, accountId);
    db.prepare("INSERT INTO account_reads (id, account_id, user_id, connections, pending, profile_views, period, extension_version, app_revision) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run(randomUUID(), accountId, by.userId, read.connections, read.pending, read.profile_views, read.period, by.extension, appRevision());
    return "saved";
  })();
}
