import type DatabaseType from "better-sqlite3";
import { createHash, randomUUID } from "node:crypto";
import type { ScrapedProfile } from "@/lib/linkedin/scraper";
import { leadKey, type BrowserBatch } from "./browser-leads.ts";
import { insertProfiles } from "./lead-store.ts";
import { appRevision } from "../release.ts";

// A browser job reads one Sales Navigator list in the operator's own LinkedIn tab.
// Pages are first stored as staged batches. They reach the leads only when the extension
// confirms that the LinkedIn account that was signed in at the start is still the one signed in.

type DB = DatabaseType.Database;
export type JobKind = "import" | "sync";
export type JobStatus = "running" | "paused" | "done" | "incomplete" | "error";
export interface BrowserJob {
  id: string; kind: JobKind; list_id: string; account_id: string; user_id: string; url: string; status: JobStatus;
  next_page: number; total: number; error: string | null; started_at: string; updated_at: string; finished_at: string | null;
  extension_version: string | null; app_revision: string | null;
}
/** `first_seen`: connection statuses recorded for the first time. Only a different earlier one counts as `changed`. */
export interface JobCounts { read: number; added: number; matched: number; first_seen: number; changed: number; unchanged: number; unknown: number; skipped: number; accepted: number; missing: number }
export type JobReport = BrowserJob & JobCounts;
/** What a request may not do, with the HTTP status that says so. */
export class JobRefused extends Error {
  readonly status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}

const OPEN = "('running','paused')";
const find = (db: DB, id: string, userId: string): BrowserJob => {
  const job = db.prepare("SELECT * FROM browser_jobs WHERE id = ?").get(id) as BrowserJob | undefined;
  // Another operator's job is reported the same way as one that does not exist.
  if (!job || job.user_id !== userId) throw new JobRefused(404, "This import or sync was not found.");
  return job;
};
const boundProfile = (db: DB, accountId: string): string => {
  const account = db.prepare("SELECT li_profile FROM accounts WHERE id = ?").get(accountId) as { li_profile: string | null } | undefined;
  if (!account) throw new JobRefused(404, "Account not found.");
  if (!account.li_profile) throw new JobRefused(409, "Confirm which LinkedIn profile this account is first. Open Setup.");
  return account.li_profile;
};

export function jobReport(db: DB, id: string): JobReport {
  const job = db.prepare("SELECT * FROM browser_jobs WHERE id = ?").get(id) as BrowserJob;
  const counts = db.prepare(
    `SELECT COALESCE(SUM(added),0) added, COALESCE(SUM(matched),0) matched, COALESCE(SUM(first_seen),0) first_seen, COALESCE(SUM(changed),0) changed, COALESCE(SUM(unchanged),0) unchanged,
            COALESCE(SUM(unknown),0) unknown, COALESCE(SUM(skipped),0) skipped, COALESCE(SUM(accepted),0) accepted
     FROM browser_job_batches WHERE job_id = ? AND applied_at IS NOT NULL`
  ).get(id) as Omit<JobCounts, "read" | "missing">;
  const read = (db.prepare("SELECT count(*) n FROM browser_job_leads WHERE job_id = ?").get(id) as { n: number }).n;
  const missing = (db.prepare(
    `SELECT count(*) n FROM list_targets lt JOIN targets t ON t.id = lt.target_id
     WHERE lt.list_id = ? AND NOT EXISTS (SELECT 1 FROM browser_job_leads b WHERE b.job_id = ? AND b.lead_key = substr(t.sales_nav_url, 1, instr(t.sales_nav_url, ',')))`
  ).get(job.list_id, id) as { n: number }).n;
  return { ...job, ...counts, read, missing: job.status === "done" ? missing : 0 };
}

/** Starts a job, or continues the unfinished one for the same list, account and link. */
export function openJob(db: DB, input: { kind: JobKind; listId: string; accountId: string; userId: string; url: string; extension?: string | null }): { job: JobReport; profile: string } {
  const extension = input.extension ?? null, revision = appRevision();
  return db.transaction(() => {
    const list = db.prepare("SELECT account_id, sales_nav_url FROM lists WHERE id = ?").get(input.listId) as { account_id: string | null; sales_nav_url: string | null } | undefined;
    if (!list) throw new JobRefused(404, "List not found.");
    const profile = boundProfile(db, input.accountId);
    if (list.account_id && list.account_id !== input.accountId) throw new JobRefused(409, "This list belongs to another LinkedIn account in Linki. Nothing was started.");
    if (input.kind === "sync" && !(list.sales_nav_url && sameList(list.sales_nav_url, input.url))) throw new JobRefused(409, "Sync reads the link saved with this list. Import the new link first.");
    if (db.prepare("SELECT 1 FROM list_imports WHERE list_id = ? AND source <> 'browser' AND status IN ('running','scheduled')").get(input.listId)) {
      throw new JobRefused(409, "An import is already queued or running for this list.");
    }
    const open = db.prepare(`SELECT * FROM browser_jobs WHERE list_id = ? AND status IN ${OPEN} ORDER BY started_at DESC LIMIT 1`).get(input.listId) as BrowserJob | undefined;
    if (open && open.kind === input.kind && open.account_id === input.accountId && open.url === input.url && open.user_id === input.userId) {
      db.prepare("DELETE FROM browser_job_batches WHERE job_id = ? AND applied_at IS NULL").run(open.id);
      // Continued with another version: both are kept, in order.
      const both = (before: string | null, now: string | null) => (!now || before?.split(", ").includes(now) ? before : before ? `${before}, ${now}` : now);
      db.prepare("UPDATE browser_jobs SET status = 'running', error = NULL, updated_at = datetime('now'), extension_version = ?, app_revision = ? WHERE id = ?")
        .run(both(open.extension_version, extension), both(open.app_revision, revision), open.id);
      return { job: jobReport(db, open.id), profile };
    }
    if (open) close(db, open.id, "error", "Replaced by a newer import or sync of this list.");
    const id = randomUUID();
    db.prepare("INSERT INTO browser_jobs (id, kind, list_id, account_id, user_id, url, extension_version, app_revision) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
      .run(id, input.kind, input.listId, input.accountId, input.userId, input.url, extension, revision);
    return { job: jobReport(db, id), profile };
  })();
}
const sameList = (a: string, b: string) => /\/people\/(\d+)/.exec(a)?.[1] === /\/people\/(\d+)/.exec(b)?.[1];

/** What the job still holds unconfirmed, for the daily limit. */
export function stagedLeads(db: DB, id: string, userId: string): { kind: JobKind; waiting: number } {
  const { kind } = find(db, id, userId);
  const { n } = db.prepare("SELECT COALESCE(SUM(json_array_length(leads)), 0) n FROM browser_job_batches WHERE job_id = ? AND applied_at IS NULL").get(id) as { n: number };
  return { kind, waiting: n };
}

/** Keeps one page until the account is confirmed. The same page sent again changes nothing. */
export function stageBatch(db: DB, id: string, userId: string, batch: BrowserBatch): void {
  db.transaction(() => {
    const job = find(db, id, userId);
    if (job.status !== "running") throw new JobRefused(409, "This import or sync is no longer running.");
    const payload = JSON.stringify(batch.profiles.map(p => [p.salesNavUrl, p.fullName, p.title, p.company, p.location, p.degree]));
    const hash = createHash("sha256").update(payload).digest("hex");
    const known = db.prepare("SELECT hash FROM browser_job_batches WHERE job_id = ? AND page = ?").get(id, batch.page) as { hash: string } | undefined;
    if (known) {
      if (known.hash === hash) return;
      throw new JobRefused(409, "This page was already received with different leads.");
    }
    const last = db.prepare("SELECT MAX(page) page FROM browser_job_batches WHERE job_id = ?").get(id) as { page: number | null };
    if (batch.page !== (last.page ?? 0) + 1) throw new JobRefused(409, `Page ${(last.page ?? 0) + 1} is expected next.`);
    db.prepare("INSERT INTO browser_job_batches (job_id, page, hash, leads) VALUES (?, ?, ?, ?)").run(id, batch.page, hash, JSON.stringify(batch.profiles));
    db.prepare("UPDATE browser_jobs SET total = ?, updated_at = datetime('now') WHERE id = ?").run(batch.total, id);
  })();
}

/** Applies the staged pages, now that the extension has seen the same account again.
 *  `last`: there are no further pages, so the job is settled against LinkedIn's own total. */
export function confirmJob(db: DB, id: string, userId: string, profile: string, last: boolean): JobReport {
  const mismatch = db.transaction(() => {
    const job = find(db, id, userId);
    if (job.status === "done" || job.status === "incomplete") return false; // the answer was lost and is asked for again
    if (job.status !== "running") throw new JobRefused(409, "This import or sync is no longer running.");
    if (boundProfile(db, job.account_id) !== profile) {
      db.prepare("DELETE FROM browser_job_batches WHERE job_id = ? AND applied_at IS NULL").run(id);
      close(db, id, "error", `This browser is signed in to LinkedIn as linkedin.com/in/${profile}, which is not this account. The pages read since the last check were discarded.`);
      return true;
    }
    const staged = db.prepare("SELECT page, leads FROM browser_job_batches WHERE job_id = ? AND applied_at IS NULL ORDER BY page").all(id) as Array<{ page: number; leads: string }>;
    for (const { page, leads } of staged) apply(db, job, page, JSON.parse(leads) as ScrapedProfile[]);
    if (staged.length) db.prepare("UPDATE browser_jobs SET next_page = ?, updated_at = datetime('now') WHERE id = ?").run(staged.at(-1)!.page + 1, id);
    if (last) settle(db, id);
    return false;
  })();
  if (mismatch) throw new JobRefused(409, jobReport(db, id).error!);
  return jobReport(db, id);
}

function apply(db: DB, job: BrowserJob, page: number, profiles: ScrapedProfile[]): void {
  const seen = db.prepare("INSERT OR IGNORE INTO browser_job_leads (job_id, lead_key) VALUES (?, ?)");
  const fresh = profiles.filter(p => seen.run(job.id, leadKey(p.salesNavUrl!)).changes > 0);
  const n = { added: 0, matched: 0, first_seen: 0, changed: 0, unchanged: 0, unknown: 0, skipped: 0, accepted: 0 };
  if (job.kind === "import") {
    // Connection status goes through observeDegree, which keeps it per account.
    const { imported } = insertProfiles(db, job.list_id, fresh.map(p => ({ ...p, degree: null })));
    n.added = imported;
    if (fresh.length) db.prepare("UPDATE lists SET sales_nav_url = ?, account_id = ? WHERE id = ?").run(job.url, job.account_id, job.list_id);
  }
  const member = db.prepare(
    `SELECT t.id FROM targets t JOIN list_targets lt ON lt.target_id = t.id WHERE lt.list_id = ? AND substr(t.sales_nav_url, 1, ?) = ? LIMIT 1`
  );
  for (const p of fresh) {
    const key = leadKey(p.salesNavUrl!);
    const target = member.get(job.list_id, key.length, key) as { id: string } | undefined;
    if (!target) { n.skipped++; continue; }
    n.matched++;
    if (p.degree === null) { n.unknown++; continue; }
    const seenAs = observeDegree(db, job.account_id, target.id, p.degree);
    n[seenAs.first ? "first_seen" : seenAs.changed ? "changed" : "unchanged"]++;
    if (seenAs.accepted) n.accepted++;
  }
  db.prepare(
    `UPDATE browser_job_batches SET applied_at = datetime('now'), leads = NULL, added = ?, matched = ?, first_seen = ?, changed = ?, unchanged = ?, unknown = ?, skipped = ?, accepted = ? WHERE job_id = ? AND page = ?`
  ).run(n.added, n.matched, n.first_seen, n.changed, n.unchanged, n.unknown, n.skipped, n.accepted, job.id, page);
}

/** Records how one account is connected to a lead. "Accepted" needs an earlier invitation and an earlier,
 *  more distant observation; the first time a 1st-degree lead is seen says nothing about an invitation. */
export function observeDegree(db: DB, accountId: string, targetId: string, degree: number): { first: boolean; changed: boolean; accepted: boolean } {
  const before = db.prepare("SELECT degree FROM account_relationships WHERE account_id = ? AND target_id = ?").get(accountId, targetId) as { degree: number } | undefined;
  const invited = db.prepare("SELECT 1 FROM targets WHERE id = ? AND connection_requested_at IS NOT NULL").get(targetId);
  const accepted = degree === 1 && before !== undefined && before.degree !== 1 && Boolean(invited);
  db.prepare(
    `INSERT INTO account_relationships (account_id, target_id, degree, observed_at, connected_at) VALUES (?, ?, ?, datetime('now'), NULL)
     ON CONFLICT(account_id, target_id) DO UPDATE SET degree = excluded.degree, observed_at = excluded.observed_at,
       connected_at = CASE WHEN ? THEN datetime('now') ELSE connected_at END`
  ).run(accountId, targetId, degree, accepted ? 1 : 0);
  // The lead's own fields describe one account. A lead shared by two accounts keeps them as they are.
  if (!db.prepare("SELECT 1 FROM account_relationships WHERE target_id = ? AND account_id <> ?").get(targetId, accountId)) {
    db.prepare("UPDATE targets SET degree = ?, connected_at = CASE WHEN ? THEN COALESCE(connected_at, datetime('now')) ELSE connected_at END WHERE id = ?").run(degree, accepted ? 1 : 0, targetId);
  }
  return { first: !before, changed: before !== undefined && before.degree !== degree, accepted };
}

function settle(db: DB, id: string): void {
  const { total, read } = jobReport(db, id);
  if (!db.prepare("SELECT 1 FROM browser_job_batches WHERE job_id = ?").get(id)) throw new JobRefused(409, "No page of this list was read yet.");
  if (total > 0 ? read >= total : read === 0) return close(db, id, "done", null);
  close(db, id, "incomplete", total > 0
    ? `LinkedIn shows ${total} leads and ${read} were read. The list may have changed while it was being read. Start again to read the rest.`
    : `${read} leads were read, but LinkedIn did not show how many the list has.`);
}
function close(db: DB, id: string, status: JobStatus, error: string | null): void {
  db.prepare("UPDATE browser_jobs SET status = ?, error = ?, updated_at = datetime('now'), finished_at = datetime('now') WHERE id = ?").run(status, error, id);
}

/** Stops for now. Confirmed pages stay; pages that were never confirmed are read again later. */
export function pauseJob(db: DB, id: string, userId: string, reason: string): JobReport {
  db.transaction(() => {
    const job = find(db, id, userId);
    if (job.status !== "running" && job.status !== "paused") return;
    db.prepare("DELETE FROM browser_job_batches WHERE job_id = ? AND applied_at IS NULL").run(id);
    db.prepare("UPDATE browser_jobs SET status = 'paused', error = ?, updated_at = datetime('now') WHERE id = ?").run(reason.slice(0, 500), id);
  })();
  return jobReport(db, id);
}

/** The list's latest job. One that has been silent for two minutes was interrupted, whatever it last said. */
export function latestJob(db: DB, listId: string, kind?: JobKind): JobReport | null {
  const row = db.prepare(`SELECT id FROM browser_jobs WHERE list_id = ? ${kind ? "AND kind = ?" : ""} ORDER BY started_at DESC, rowid DESC LIMIT 1`).get(...(kind ? [listId, kind] : [listId])) as { id: string } | undefined;
  if (!row) return null;
  db.prepare(
    `UPDATE browser_jobs SET status = 'paused', error = 'The browser stopped before the list was finished. Continue to read the rest.'
     WHERE id = ? AND status = 'running' AND updated_at < datetime('now', '-2 minutes')`
  ).run(row.id);
  return jobReport(db, row.id);
}
