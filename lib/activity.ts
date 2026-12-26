import type DatabaseType from "better-sqlite3";
import { createHash } from "node:crypto";
import { jobReport, type BrowserJob } from "./linkedin/browser-jobs.ts";

// One record for everything Linki read, looked up or tried, built from what each job stored about itself.
// Nothing is filled in afterwards: a field that a job did not store is null and named under `gaps`.

type DB = DatabaseType.Database;
export type ActivityKind = "import" | "list_sync" | "account_sync" | "email_lookup" | "export";
export type ActivitySource = "browser_extension" | "server_session" | "apollo" | "company_websites" | "csv_file" | "linki" | "unknown";
export interface Activity {
  id: string;
  kind: ActivityKind;
  source: ActivitySource;
  status: string;
  started_at: string;
  finished_at: string | null;
  list: { id: string; name: string } | null;
  account: { name: string; profile: string | null } | null;
  /** Short fingerprints: enough to compare two records, not enough to find the LinkedIn list or account. */
  list_key: string | null;
  account_key: string | null;
  counts: Record<string, number | null>;
  /** The list as it is now, read back from the database. */
  now: { members: number; duplicates: number } | null;
  period: string | null;
  extension_version: string | null;
  app_revision: string | null;
  error: string | null;
  gaps: string[];
  /** For a download: what was in it, in words. */
  about?: string;
}

const key = (value: string | null | undefined) => (value ? createHash("sha256").update(value).digest("hex").slice(0, 10) : null);
const SCOPE: Record<string, string> = { all: "everything", selected: "selected records", filtered: "filtered results", lists: "chosen lists" };
const linkedInList = (url: string | null) => /\/people\/(\d+)/.exec(url ?? "")?.[1] ?? null;

export function listActivity(db: DB, userId: string, limit = 100): Activity[] {
  const lists = new Map((db.prepare("SELECT id, name FROM lists").all() as { id: string; name: string }[]).map(l => [l.id, l]));
  const accounts = new Map((db.prepare("SELECT id, name, li_profile FROM accounts").all() as { id: string; name: string; li_profile: string | null }[]).map(a => [a.id, a]));
  const account = (id: string | null) => { const a = id ? accounts.get(id) : undefined; return a ? { name: a.name, profile: a.li_profile } : null; };
  const members = db.prepare("SELECT count(*) n FROM list_targets WHERE list_id = ?");
  const distinct = db.prepare(
    `SELECT count(*) n FROM (SELECT 1 FROM targets t JOIN list_targets lt ON lt.target_id = t.id
     WHERE lt.list_id = ? AND instr(COALESCE(t.sales_nav_url, ''), ',') > 0 GROUP BY substr(t.sales_nav_url, 1, instr(t.sales_nav_url, ',')) HAVING count(*) > 1)`);
  const now = (id: string) => (lists.has(id) ? { members: (members.get(id) as { n: number }).n, duplicates: (distinct.get(id) as { n: number }).n } : null);
  const gaps = (record: Partial<Record<"account_key" | "extension_version" | "app_revision", string | null>>, more: string[] = []) => [
    ...(record.account_key === null ? ["LinkedIn account"] : []), ...(record.extension_version === null ? ["extension version"] : []),
    ...(record.app_revision === null ? ["Linki version"] : []), ...more];

  const reads = (db.prepare("SELECT * FROM browser_jobs WHERE user_id = ? ORDER BY started_at DESC LIMIT ?").all(userId, limit) as BrowserJob[]).map((job): Activity => {
    const r = jobReport(db, job.id), known = { account_key: key(job.account_id), extension_version: job.extension_version, app_revision: job.app_revision };
    // Before versions were recorded, a status seen for the first time was counted as changed.
    const mixed = job.app_revision === null && job.extension_version === null;
    return {
      id: job.id, kind: job.kind === "import" ? "import" : "list_sync", source: "browser_extension", status: job.status, started_at: job.started_at, finished_at: job.finished_at,
      list: lists.get(job.list_id) ?? null, account: account(job.account_id), list_key: key(linkedInList(job.url)),
      counts: { on_linkedin: job.total || null, read: r.read, matched: r.matched, added: r.added, first_seen: mixed ? null : r.first_seen, changed: mixed ? null : r.changed, unchanged: r.unchanged, skipped: r.skipped, unknown: r.unknown, accepted: r.accepted },
      now: now(job.list_id), period: null, error: job.error, ...known, gaps: gaps(known, mixed ? ["which connection statuses changed"] : []),
    };
  });

  // Imports from before browser jobs. They belong to no operator and kept few details.
  const older = (db.prepare("SELECT * FROM list_imports ORDER BY started_at DESC LIMIT ?").all(limit) as {
    id: string; list_id: string; status: string; total: number; count: number; imported: number; skipped: number; error: string | null;
    started_at: string; finished_at: string | null; account_id: string | null; sales_nav_url: string | null; source: string | null;
  }[]).map((job): Activity => {
    const browser = job.source === "browser", known = { account_key: key(job.account_id), extension_version: null, app_revision: null };
    return {
      id: job.id, kind: "import", source: browser ? "browser_extension" : job.source === "apollo" ? "apollo" : job.source === "linkedin" ? "server_session" : "unknown",
      status: job.status, started_at: job.started_at, finished_at: job.finished_at, list: lists.get(job.list_id) ?? null, account: account(job.account_id), list_key: key(linkedInList(job.sales_nav_url)),
      counts: { on_linkedin: job.total || null, read: job.count, added: job.imported, matched: job.skipped, changed: null },
      now: now(job.list_id), period: null, error: job.error, account_key: known.account_key, extension_version: null, app_revision: null,
      gaps: gaps(browser ? known : { account_key: known.account_key, app_revision: null }, job.status === "done" ? ["which details of known people changed"] : []),
    };
  });

  const numbers = (db.prepare("SELECT * FROM account_reads WHERE user_id = ? ORDER BY read_at DESC LIMIT ?").all(userId, limit) as {
    id: string; account_id: string; connections: number; pending: number; profile_views: number; period: string | null; extension_version: string | null; app_revision: string | null; read_at: string;
  }[]).map((r): Activity => {
    const known = { account_key: key(r.account_id), extension_version: r.extension_version, app_revision: r.app_revision };
    return { id: r.id, kind: "account_sync", source: "browser_extension", status: "done", started_at: r.read_at, finished_at: r.read_at, list: null, account: account(r.account_id), list_key: null,
      counts: { connections: r.connections, pending: r.pending, profile_views: r.profile_views }, now: null, period: r.period, error: null, ...known, gaps: gaps(known, r.period ? [] : ["period of the profile views"]) };
  });
  // The numbers an account shows may come from before each read was recorded.
  const kept = (db.prepare(
    `SELECT id, li_stats_synced_at at, li_stats_source source, li_connections connections, li_pending pending, li_profile_views profile_views, li_views_period period FROM accounts a
     WHERE li_stats_synced_at IS NOT NULL AND NOT EXISTS (SELECT 1 FROM account_reads r WHERE r.account_id = a.id AND r.read_at >= a.li_stats_synced_at)`
  ).all() as { id: string; at: string; source: string | null; connections: number | null; pending: number | null; profile_views: number | null; period: string | null }[]).map((r): Activity => ({
    id: `numbers-${key(r.id + r.at)}`, kind: "account_sync", source: r.source === "browser" ? "browser_extension" : "unknown", status: "done", started_at: r.at, finished_at: r.at, list: null, account: account(r.id), list_key: null,
    account_key: key(r.id), counts: { connections: r.connections, pending: r.pending, profile_views: r.profile_views }, now: null, period: r.period, extension_version: null, app_revision: null, error: null,
    gaps: [...(r.source === "browser" ? [] : ["how the numbers were read"]), "extension version", "Linki version", ...(r.period ? [] : ["period of the profile views"])],
  }));

  const lookups = (db.prepare(
    `SELECT j.id, j.list_id, j.status, j.error, j.started_at, j.finished_at, count(i.target_id) selected, count(i.outcome) checked,
            COALESCE(SUM(i.outcome = 'verified'), 0) confirmed, COALESCE(SUM(i.outcome IN ('candidate','catch_all')), 0) candidates
     FROM enrichment_jobs j LEFT JOIN enrichment_items i ON i.job_id = j.id WHERE j.user_id = ? GROUP BY j.id ORDER BY j.started_at DESC LIMIT ?`
  ).all(userId, limit) as { id: string; list_id: string; status: string; error: string | null; started_at: string; finished_at: string | null; selected: number; checked: number; confirmed: number; candidates: number }[]).map((job): Activity => ({
    id: job.id, kind: "email_lookup", source: "company_websites", status: job.status, started_at: job.started_at, finished_at: job.finished_at, list: lists.get(job.list_id) ?? null, account: null, list_key: null, account_key: null,
    counts: { selected: job.selected, checked: job.checked, confirmed: job.confirmed, candidates: job.candidates }, now: null, period: null, extension_version: null, app_revision: null, error: job.error, gaps: [],
  }));

  const files = (db.prepare("SELECT * FROM csv_imports WHERE user_id = ? ORDER BY imported_at DESC LIMIT ?").all(userId, limit) as {
    id: string; list_id: string; row_count: number; added: number; updated: number; already: number; rejected: number; error: string | null; app_revision: string | null; imported_at: string;
  }[]).map((job): Activity => ({
    id: job.id, kind: "import", source: "csv_file", status: !job.error ? "done" : job.added + job.updated + job.already ? "incomplete" : "error",
    started_at: job.imported_at, finished_at: job.imported_at, list: lists.get(job.list_id) ?? null, account: null, list_key: null, account_key: null,
    counts: { read: job.row_count, added: job.added, known_added: job.updated, already: job.already, rejected: job.rejected },
    now: now(job.list_id), period: null, extension_version: null, app_revision: job.app_revision, error: job.error, gaps: gaps({ app_revision: job.app_revision }),
  }));

  const downloads = (db.prepare("SELECT * FROM data_exports WHERE user_id = ? ORDER BY exported_at DESC LIMIT ?").all(userId, limit) as {
    id: string; kind: string; format: string; scope: string; records: number; app_revision: string | null; exported_at: string;
  }[]).map((job): Activity => ({
    id: job.id, kind: "export", source: "linki", status: "done", started_at: job.exported_at, finished_at: job.exported_at, list: null, account: null, list_key: null, account_key: null,
    about: `${job.kind === "companies" ? "Companies" : "Contacts"}, ${job.format === "xlsx" ? "Excel" : "CSV"}, ${SCOPE[job.scope] ?? job.scope}`,
    counts: { records: job.records }, now: null, period: null, extension_version: null, app_revision: job.app_revision, error: null, gaps: gaps({ app_revision: job.app_revision }),
  }));

  return [...reads, ...older, ...numbers, ...kept, ...lookups, ...files, ...downloads].sort((a, b) => b.started_at.localeCompare(a.started_at)).slice(0, limit);
}

/** The same record without names, for a report or a support request. */
export function redacted({ list: _list, account: _account, error, ...record }: Activity) {
  // An error text may name a LinkedIn profile.
  return { ...record, error: error?.replace(/linkedin\.com\/in\/[^\s,.]+/g, "linkedin.com/in/…") ?? null };
}
