import type DatabaseType from "better-sqlite3";
import { randomUUID } from "node:crypto";
import { LIST_ORDER } from "../list-order.ts";
import type { OpenEnrich } from "./client.ts";
import { companyDomain, judge, personName, plain, type Evidence, type Outcome, type Reading } from "./evidence.ts";
import { fillCompanyDomains } from "../company-link.ts";
import { callsItself, RESOLVER, resolveCompany, type Resolved } from "./resolve.ts";
import { findPerson, READER, type SiteReader } from "./site.ts";
import type { Claimed, LeadStore, Person } from "./store.ts";

// Linki keeps the selection and shows the outcome. The work itself is recorded in PostgreSQL.
// The two databases cannot share a transaction, so Linki first writes the job and its people (the outbox), then carries it
// over, then copies the results back by target ID. Each step can be repeated without a second lookup or a second write.

type DB = DatabaseType.Database;
export type EnrichmentStatus = "queued" | "running" | "done" | "error";
export interface EnrichmentItem { target_id: string; first_name: string; last_name: string; company: string | null; title: string | null; domain: string; outcome: Outcome | null; email: string | null; evidence: Evidence | null; verified_at: string | null;
  /** A confirmed address that Linki already had and that differs from this result. It is kept. */
  kept_email?: string | null }
export interface EnrichmentJob { id: string; list_id: string; status: EnrichmentStatus; remote_id: string | null; error: string | null; started_at: string; finished_at: string | null; items: EnrichmentItem[] }
export type Problem = "verified" | "not_approved" | "no_name" | "no_company" | "bad_website";
export interface Preview { target_id: string; name: string; title: string | null; company: string | null; domain: string; problem: Problem | null }

/** `approved` lists the only people who may be looked up. Null means there is no such limit. `max` is for one job, `total` for all of them, or null when the named contacts are the only limit. */
export interface Scope { approved: string[] | null; max: number; total?: number | null }
export class EnrichmentRefused extends Error {
  readonly status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}

export const ENRICHMENT_TABLES = [
  `CREATE TABLE IF NOT EXISTS enrichment_jobs (
    id TEXT PRIMARY KEY,
    list_id TEXT NOT NULL REFERENCES lists(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL,
    request_key TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'queued' CHECK(status IN ('queued', 'running', 'done', 'error')),
    remote_id TEXT,
    error TEXT,
    started_at TEXT NOT NULL DEFAULT (datetime('now')),
    finished_at TEXT,
    UNIQUE (user_id, request_key)
  )`,
  "CREATE INDEX IF NOT EXISTS idx_enrichment_jobs_list ON enrichment_jobs(list_id, started_at)",
  `CREATE TABLE IF NOT EXISTS enrichment_items (
    job_id TEXT NOT NULL REFERENCES enrichment_jobs(id) ON DELETE CASCADE,
    target_id TEXT NOT NULL REFERENCES targets(id) ON DELETE CASCADE,
    first_name TEXT NOT NULL, last_name TEXT NOT NULL, company TEXT, title TEXT, domain TEXT NOT NULL,
    outcome TEXT, email TEXT, evidence TEXT, verified_at TEXT, applied_at TEXT,
    PRIMARY KEY (job_id, target_id)
  )`,
  "CREATE INDEX IF NOT EXISTS idx_enrichment_items_target ON enrichment_items(target_id)",
  // How the website of a contact was found, when Linki looked for it. Kept per company, so colleagues share one answer.
  "ALTER TABLE enrichment_items ADD COLUMN website TEXT",
  `CREATE TABLE IF NOT EXISTS company_websites (
    company_key TEXT PRIMARY KEY,
    status TEXT NOT NULL CHECK(status IN ('found', 'ambiguous', 'not_found')),
    domain TEXT, evidence TEXT NOT NULL, resolver TEXT NOT NULL,
    checked_at TEXT NOT NULL
  )`,
];

interface Row { id: string; first_name: string | null; last_name: string | null; full_name: string | null; title: string | null; company: string | null; email: string | null; email_status: string | null; domain: string | null }
const members = (db: DB, listId: string, ids: string[]) => {
  const read = db.prepare(
    `SELECT t.id, t.first_name, t.last_name, t.full_name, t.title, t.company, t.email, t.email_status,
            COALESCE((SELECT i.domain FROM enrichment_items i JOIN enrichment_jobs j ON j.id = i.job_id WHERE i.target_id = t.id AND i.domain <> '' ORDER BY j.started_at DESC LIMIT 1), c.website, c.domain) domain
     FROM targets t JOIN list_targets lt ON lt.target_id = t.id LEFT JOIN companies c ON c.id = t.company_id WHERE lt.list_id = ? AND t.id = ?`);
  return ids.map(id => read.get(listId, id) as Row | undefined);
};

/** Exactly the chosen people, what would be sent for each, and what stands in the way. Writes nothing. */
export function previewEnrichment(db: DB, listId: string, chosen: { id: string; domain?: string }[], scope: Scope): Preview[] {
  const ids = chosen.map(c => c.id);
  if (!ids.length) throw new EnrichmentRefused(400, "Select at least one contact.");
  if (new Set(ids).size !== ids.length) throw new EnrichmentRefused(400, "The same contact was selected twice.");
  if (ids.length > scope.max) throw new EnrichmentRefused(400, `Select up to ${scope.max} contacts at a time.`);
  const rows = members(db, listId, ids);
  // In the pilot an approved contact stays the person who was looked up first, whatever the record is renamed to.
  const first = db.prepare("SELECT first_name, last_name FROM enrichment_items WHERE target_id = ? ORDER BY rowid LIMIT 1");
  const renamed = (id: string, name: ReturnType<typeof personName>) => {
    const was = first.get(id) as { first_name: string; last_name: string } | undefined;
    return !!was && (was.first_name !== name?.first || was.last_name !== name?.last);
  };
  if (rows.some(row => !row)) throw new EnrichmentRefused(404, "A selected contact is no longer in this list. Reload the page.");
  return rows.map((row, i) => {
    const r = row!, name = personName(r), typed = chosen[i].domain?.trim() ?? r.domain ?? "", domain = companyDomain(typed);
    const problem: Problem | null = r.email && r.email_status === "verified" ? "verified"
      : scope.approved && (!scope.approved.includes(r.id) || renamed(r.id, name)) ? "not_approved"
      : !name ? "no_name" : !typed ? (r.company?.trim() ? null : "no_company") : !domain ? "bad_website" : null;
    return { target_id: r.id, name: r.full_name ?? [r.first_name, r.last_name].filter(Boolean).join(" "), title: r.title, company: r.company, domain: domain ?? typed, problem };
  });
}

/** Whom to look up when nobody was picked: allowed, with a full name, without an address and never looked up before. */
export function suggestEnrichment(db: DB, listId: string, scope: Scope): string[] {
  const rows = db.prepare(
    `SELECT t.id, t.first_name, t.last_name, t.full_name FROM targets t JOIN list_targets lt ON lt.target_id = t.id
     WHERE lt.list_id = ? AND COALESCE(t.email, '') = '' AND NOT EXISTS (SELECT 1 FROM enrichment_items i WHERE i.target_id = t.id)
     ${LIST_ORDER}`).all(listId) as Row[];
  return rows.filter(r => personName(r) && (!scope.approved || scope.approved.includes(r.id))).map(r => r.id).slice(0, scope.max);
}

/** Records the job. The same request key returns the same job, so a repeated click starts nothing new. */
export function startEnrichment(db: DB, input: { listId: string; userId: string; requestKey: string; chosen: { id: string; domain?: string }[]; scope: Scope }): EnrichmentJob {
  return db.transaction(() => {
    const known = db.prepare("SELECT id FROM enrichment_jobs WHERE user_id = ? AND request_key = ?").get(input.userId, input.requestKey) as { id: string } | undefined;
    if (known) return readEnrichment(db, known.id, input.userId);
    const preview = previewEnrichment(db, input.listId, input.chosen, input.scope);
    if (preview.some(p => p.problem)) throw new EnrichmentRefused(409, "Some of the selected contacts are not ready. Nothing was started.");
    const total = input.scope.total === undefined ? input.scope.max : input.scope.total;
    if (input.scope.approved && total !== null) {
      const used = (db.prepare("SELECT DISTINCT target_id FROM enrichment_items").all() as { target_id: string }[]).map(r => r.target_id);
      if (new Set([...used, ...preview.map(p => p.target_id)]).size > total) throw new EnrichmentRefused(409, `The approval covers ${total} contacts in total. Nothing was started.`);
    }
    const busy = db.prepare("SELECT 1 FROM enrichment_items i JOIN enrichment_jobs j ON j.id = i.job_id WHERE i.target_id = ? AND j.status <> 'done'");
    if (preview.some(p => busy.get(p.target_id))) throw new EnrichmentRefused(409, "One of these contacts is already being looked up. Wait for it, or continue that job.");
    const id = randomUUID();
    db.prepare("INSERT INTO enrichment_jobs (id, list_id, user_id, request_key) VALUES (?, ?, ?, ?)").run(id, input.listId, input.userId, input.requestKey);
    const add = db.prepare("INSERT INTO enrichment_items (job_id, target_id, first_name, last_name, company, title, domain) VALUES (?, ?, ?, ?, ?, ?, ?)");
    for (const row of members(db, input.listId, preview.map(p => p.target_id))) {
      const name = personName(row!)!;
      add.run(id, row!.id, name.first, name.last, row!.company, row!.title, preview.find(p => p.target_id === row!.id)!.domain);
    }
    return readEnrichment(db, id, input.userId);
  })();
}

export function readEnrichment(db: DB, id: string, userId: string): EnrichmentJob {
  const job = db.prepare("SELECT * FROM enrichment_jobs WHERE id = ?").get(id) as (Omit<EnrichmentJob, "items"> & { user_id: string }) | undefined;
  // Another operator's job is reported the same way as one that does not exist.
  if (!job || job.user_id !== userId) throw new EnrichmentRefused(404, "This enrichment was not found.");
  const items = db.prepare(`SELECT i.target_id, i.first_name, i.last_name, i.company, i.title, i.domain, i.outcome, i.email, i.evidence, i.verified_at,
            CASE WHEN t.email_status = 'verified' AND i.outcome IS NOT NULL AND t.email IS NOT COALESCE(i.email, json_extract(i.evidence, '$.candidate')) THEN t.email END kept_email
     FROM enrichment_items i JOIN targets t ON t.id = i.target_id WHERE i.job_id = ? ORDER BY i.rowid`).all(id) as (Omit<EnrichmentItem, "evidence"> & { evidence: string | null })[];
  const { id: jobId, list_id, status, remote_id, error, started_at, finished_at } = job;
  return { id: jobId, list_id, status, remote_id, error, started_at, finished_at, items: items.map(i => ({ ...i, evidence: i.evidence ? JSON.parse(i.evidence) as Evidence : null })) };
}
/** The last lookup that went all the way: asked, answered and stored. */
export function lastLookup(db: DB): { at: string; checked: number } | null {
  const row = db.prepare(`SELECT j.finished_at at, count(i.target_id) checked FROM enrichment_jobs j JOIN enrichment_items i ON i.job_id = j.id AND i.outcome IS NOT NULL AND i.outcome <> 'failed'
    WHERE j.status = 'done' AND j.finished_at IS NOT NULL GROUP BY j.id ORDER BY j.finished_at DESC LIMIT 1`).get() as { at: string; checked: number } | undefined;
  return row ?? null;
}
export function latestEnrichment(db: DB, listId: string, userId: string): EnrichmentJob | null {
  const row = db.prepare("SELECT id FROM enrichment_jobs WHERE list_id = ? AND user_id = ? ORDER BY started_at DESC, rowid DESC LIMIT 1").get(listId, userId) as { id: string } | undefined;
  return row ? readEnrichment(db, row.id, userId) : null;
}

export interface Workers { store: LeadStore; find: OpenEnrich; reader: SiteReader; publicWebsite: (domain: string) => Promise<boolean>; pause?: (ms: number) => Promise<unknown>; now?: () => Date }

const WEBSITE_DAYS = 30;
/** People looked up at the same time. OpenEnrich answers at most three requests at once, and the screen needs one of them. */
const AT_ONCE = 2;
async function together(work: () => Promise<void>): Promise<void> {
  const results = await Promise.allSettled(Array.from({ length: AT_ONCE }, work));
  const failed = results.find(r => r.status === "rejected");
  if (failed) throw failed.reason;
}
/** Finds the website of each person's company once, and keeps the answer for their colleagues. */
async function findWebsites(db: DB, job: string, w: Workers): Promise<void> {
  const open = db.prepare(
    `SELECT i.target_id, i.company, t.location FROM enrichment_items i JOIN targets t ON t.id = i.target_id WHERE i.job_id = ? AND i.domain = '' AND i.website IS NULL`
  ).all(job) as { target_id: string; company: string | null; location: string | null }[];
  const known = db.prepare("SELECT evidence FROM company_websites WHERE company_key = ? AND resolver = ? AND checked_at > ?");
  const keep = db.prepare("INSERT INTO company_websites (company_key, status, domain, evidence, resolver, checked_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(company_key) DO UPDATE SET status = excluded.status, domain = excluded.domain, evidence = excluded.evidence, resolver = excluded.resolver, checked_at = excluded.checked_at");
  const save = db.prepare("UPDATE enrichment_items SET website = ?, domain = COALESCE(?, '') WHERE job_id = ? AND target_id = ? AND website IS NULL");
  // Colleagues share one search, so companies are what is worked on side by side.
  const companies = new Map<string, typeof open>();
  for (const person of open) {
    const key = `${plain(person.company ?? "").replace(/[^\p{L}\p{N}]+/gu, " ").trim()}|${plain(person.location ?? "").replace(/[^\p{L}\p{N}]+/gu, " ").trim()}`;
    companies.set(key, [...companies.get(key) ?? [], person]);
  }
  const queue = [...companies];
  await together(async () => { for (let next; (next = queue.shift());) {
    const [company, people] = next, person = people[0];
    const since = new Date((w.now?.() ?? new Date()).getTime() - WEBSITE_DAYS * 86_400_000).toISOString();
    const earlier = known.get(company, RESOLVER, since) as { evidence: string } | undefined;
    const answer = earlier ? JSON.parse(earlier.evidence) as Resolved : await resolveCompany(person.company, person.location, w);
    if (!earlier && person.company) keep.run(company, answer.status, answer.domain, JSON.stringify(answer), RESOLVER, answer.checked_at);
    for (const colleague of people) save.run(JSON.stringify(answer), answer.domain, job, colleague.target_id);
  } });
}

async function lookUp(item: Claimed, website: Resolved | null, w: Workers): Promise<Evidence> {
  const began = Date.now(), now = (w.now?.() ?? new Date()).toISOString(), domain = item.domain ?? "";
  const person = { first: item.first_name, last: item.last_name, company: item.company, domain };
  const reading: Reading = {
    names_company: false, seen: [], named_on: null, mailbox: null, read_at: now, pages: 0, reused: false, requests: 0, took_ms: 0, reader: READER, resolver: website ? RESOLVER : null, found_by: website ? "linki" : "operator", tried: website?.tried ?? [],
  };
  const answer = (site: Parameters<typeof judge>[1], found: Parameters<typeof judge>[2]) => judge(person, site, found, now, { ...reading, took_ms: Date.now() - began });
  const nowhere = { domain, mx: [], hasWebsite: false };
  if (!domain || companyDomain(domain) !== domain || !await w.publicWebsite(domain)) return answer(nowhere, null);
  const [site, read] = await Promise.all([w.find.company(domain), w.reader.read(domain, person.last)]);
  Object.assign(reading, { names_company: !!person.company && read.pages.some(p => callsItself(p, person.company!)), pages: read.pages.length, reused: read.cached, requests: read.requests, read_at: read.read_at });
  // The person is looked up only when the website belongs to the right company.
  if (answer(site, null).outcome === "needs_review") return answer(site, null);
  Object.assign(reading, findPerson(read, person));
  // What the website itself shows settles it. Only otherwise is OpenEnrich asked for this person.
  const shown = answer(site, null);
  return shown.outcome === "verified" ? shown : answer(site, await w.find.find(person));
}

// Each API route is its own bundle, so what is running is kept on the process.
const running = ((globalThis as { linkiEnrichments?: Map<string, Promise<void>> }).linkiEnrichments ??= new Map<string, Promise<void>>());
/** Carries a job on from wherever it stopped. Two calls for one job share the same work. */
export function runEnrichment(db: DB, id: string, w: Workers): Promise<void> {
  const active = running.get(id);
  if (active) return active;
  const work = carry(db, id, w).catch(error => {
    // Only a code goes to the log: messages may contain addresses.
    console.error("[enrichment]", id, error instanceof Error ? (error as NodeJS.ErrnoException).code ?? error.name : "error");
    db.prepare("UPDATE enrichment_jobs SET status = 'error', error = ? WHERE id = ? AND status <> 'done'").run("The email finder could not be reached. Nothing was lost. Press Continue to try again.", id);
  }).finally(() => running.delete(id));
  running.set(id, work);
  return work;
}

async function carry(db: DB, id: string, w: Workers): Promise<void> {
  const pause = w.pause ?? (ms => new Promise(resolve => setTimeout(resolve, ms)));
  const job = db.prepare("SELECT status FROM enrichment_jobs WHERE id = ?").get(id) as { status: EnrichmentStatus } | undefined;
  if (!job || job.status === "done") return;
  db.prepare("UPDATE enrichment_jobs SET status = 'running', error = NULL WHERE id = ?").run(id);
  await findWebsites(db, id, w);
  const people = db.prepare("SELECT target_id, first_name, last_name, company, title, domain FROM enrichment_items WHERE job_id = ? ORDER BY rowid").all(id) as Person[];
  const website = db.prepare("SELECT website FROM enrichment_items WHERE job_id = ? AND first_name = ? AND last_name = ? AND domain = ? LIMIT 1");
  const remote = await w.store.open(id, people);
  db.prepare("UPDATE enrichment_jobs SET status = 'running', remote_id = ?, error = NULL WHERE id = ?").run(remote, id);
  const work = async (item: Claimed) => {
    let evidence: Evidence | null = null;
    try {
      const found = website.get(id, item.first_name, item.last_name, item.domain ?? "") as { website: string | null } | undefined;
      evidence = await lookUp(item, found?.website ? JSON.parse(found.website) as Resolved : null, w);
    } catch { await w.store.retry(remote, item, "lookup_failed"); }
    if (evidence) await w.store.finish(remote, item, evidence);
  };
  const active = new Set<Promise<void>>(), failed: unknown[] = [];
  // A failed lookup waits 15, then 30 seconds. An abandoned one is free again after its three-minute lease.
  for (let idle = 0; idle < 60 && !failed.length;) {
    while (active.size < AT_ONCE) {
      const [item] = await w.store.claim(remote);
      if (!item) break;
      const task: Promise<void> = work(item).catch(error => { failed.push(error); }).finally(() => active.delete(task));
      active.add(task);
    }
    if (active.size) { idle = 0; await Promise.race(active); }
    else if (await w.store.finished(remote)) break;
    else { idle++; await pause(5_000); }
  }
  await Promise.all(active);
  if (failed.length) throw failed[0];
  if (!await w.store.finished(remote)) throw new Error("not_finished");
  copyResults(db, id, await w.store.results(remote));
}

/** Copies results to Linki once. A verified address that Linki already has is never replaced. */
export function copyResults(db: DB, id: string, results: Awaited<ReturnType<LeadStore["results"]>>): void {
  db.transaction(() => {
    const save = db.prepare("UPDATE enrichment_items SET outcome = ?, email = ?, evidence = ?, verified_at = ?, applied_at = datetime('now') WHERE job_id = ? AND target_id = ? AND applied_at IS NULL");
    const apply = db.prepare("UPDATE targets SET email = ?, email_status = 'verified' WHERE id = ? AND NOT (email IS NOT NULL AND email_status IS 'verified')");
    for (const r of results) {
      const saved = save.run(r.outcome, r.email, r.evidence ? JSON.stringify(r.evidence) : null, r.verified_at, id, r.target_id).changes;
      if (saved && r.outcome === "verified" && r.email) apply.run(r.email, r.target_id);
    }
    const open = db.prepare("SELECT count(*) n FROM enrichment_items WHERE job_id = ? AND applied_at IS NULL").get(id) as { n: number };
    if (open.n) throw new Error("results_missing");
    db.prepare("UPDATE enrichment_jobs SET status = 'done', error = NULL, finished_at = datetime('now') WHERE id = ? AND status <> 'done'").run(id);
    // A website that was confirmed now also serves the company record, where nobody has entered one.
    fillCompanyDomains(db);
  })();
}
