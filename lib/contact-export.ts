import type DatabaseType from "better-sqlite3";
import { randomUUID } from "node:crypto";
import Papa from "papaparse";
import type { ActiveFilter } from "@/components/ui/FilterBar";
import { buildFilterClause, searchClause } from "./contact-filter.ts";
import { TEST_CONTACTS } from "./test-contacts.ts";
import { workbook } from "./xlsx.ts";

// One description of a contact and of a company for every download, as CSV or as an Excel workbook.

type DB = DatabaseType.Database;

/** One file holds this many records at most. A larger set is downloaded list by list. */
export const MAX_EXPORT = 20_000;

export type ExportKind = "contacts" | "companies";
export type ExportFormat = "csv" | "xlsx";
export type Selection =
  | { scope: "all" }
  | { scope: "selected"; ids: string[] }
  | { scope: "lists"; lists: string[] }
  | { scope: "filtered"; ids: string[] }
  | { scope: "filtered"; list_id?: string; search?: string; filters?: ActiveFilter[] };
export interface Sheet { header: string[]; rows: string[][] }

const text = (value: unknown) => (value === null || value === undefined ? "" : String(value));
const strings = (value: unknown): value is string[] => Array.isArray(value) && value.length <= 100_000 && value.every(v => typeof v === "string" && v.length > 0 && v.length <= 100);

/** What a request asks for, or null when it is not one of the shapes above. */
export function selection(value: unknown): Selection | null {
  const s = value as Record<string, unknown> | null;
  if (!s || typeof s !== "object") return null;
  if (s.scope === "all") return { scope: "all" };
  if (s.scope === "selected") return strings(s.ids) ? { scope: "selected", ids: s.ids } : null;
  if (s.scope === "lists") return strings(s.lists) ? { scope: "lists", lists: s.lists } : null;
  if (s.scope !== "filtered") return null;
  if (s.ids !== undefined) return strings(s.ids) ? { scope: "filtered", ids: s.ids } : null;
  const filters = s.filters ?? [];
  if (!Array.isArray(filters) || filters.length > 30 || !filters.every(f => f && typeof f.field === "string" && typeof f.op === "string" && (f.value === undefined || typeof f.value === "string"))) return null;
  return { scope: "filtered", list_id: typeof s.list_id === "string" ? s.list_id : undefined, search: typeof s.search === "string" ? s.search : undefined, filters: filters as ActiveFilter[] };
}

const ORDER = "ORDER BY t.created_at DESC, t.rowid";

/** The chosen contacts, each once. Test contacts are left out of "everything" unless they are asked for. */
export function contactIds(db: DB, chosen: Selection, includeTest = false): string[] {
  const found = (rows: unknown[]) => (rows as { id: string }[]).map(r => r.id);
  if ("ids" in chosen) return found(db.prepare(`SELECT t.id FROM targets t WHERE t.id IN (SELECT value FROM json_each(?)) ${ORDER}`).all(JSON.stringify(chosen.ids)));
  if (chosen.scope === "lists") return found(db.prepare(`SELECT t.id FROM targets t WHERE t.id IN (SELECT target_id FROM list_targets WHERE list_id IN (SELECT value FROM json_each(?))) ${ORDER}`).all(JSON.stringify(chosen.lists)));
  const filtered = chosen.scope === "filtered" ? chosen : null;
  const search = searchClause(filtered?.search), filters = buildFilterClause(filtered?.filters ?? []);
  const list = filtered?.list_id ? " AND t.id IN (SELECT target_id FROM list_targets WHERE list_id = ?)" : "";
  // A chosen list is downloaded as it is. Across everything, a test is not real outreach.
  const test = !includeTest && !filtered?.list_id ? ` AND t.id NOT IN (${TEST_CONTACTS})` : "";
  const values: unknown[] = [...search.params, ...filters.params];
  if (filtered?.list_id) values.push(filtered.list_id);
  return found(db.prepare(`SELECT t.id FROM targets t WHERE 1=1${search.sql}${filters.sql}${list}${test} ${ORDER}`).all(...values));
}

export function companyIds(db: DB, chosen: Selection): string[] {
  const rows = "ids" in chosen
    ? db.prepare("SELECT id FROM companies WHERE id IN (SELECT value FROM json_each(?)) ORDER BY name COLLATE NOCASE").all(JSON.stringify(chosen.ids))
    : chosen.scope === "all" ? db.prepare("SELECT id FROM companies ORDER BY name COLLATE NOCASE").all() : [];
  return (rows as { id: string }[]).map(r => r.id);
}

const has = (db: DB, table: string) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table);
const EMAIL_STATUS: Record<string, string> = { verified: "Confirmed", unverified: "Unverified", invalid: "Invalid", catchall: "Catch-all" };
const FOUND: Record<string, string> = { published: "Published on the company website", provider: "From a data provider", pattern: "Guess from the usual pattern" };

export const CONTACT_COLUMNS = ["Full name", "First name", "Last name", "Title", "Company", "Industry", "Company website", "Company domain", "Location", "City", "Country",
  "Email", "Email status", "Candidate email 1", "Candidate email 2", "Candidate email 3", "Phone", "LinkedIn URL", "Sales Nav URL", "Connection status", "Degree",
  "Connection requested (UTC)", "Connected (UTC)", "Message sent (UTC)", "Last reply (UTC)", "Email reply (UTC)", "Source lists", "Imported (UTC)", "Last synchronised (UTC)",
  "Enrichment source", "Enrichment evidence", "Evidence seen (UTC)", "Enrichment checked (UTC)", "Headline", "Summary", "Notes", "Test record"];

interface Target {
  id: string; full_name: string | null; first_name: string | null; last_name: string | null; title: string | null; company: string | null; location: string | null; city: string | null; country: string | null;
  email: string | null; email_status: string | null; phone: string | null; linkedin_url: string | null; sales_nav_url: string | null; degree: number | null;
  connection_requested_at: string | null; connected_at: string | null; message_sent_at: string | null; last_replied_at: string | null; email_replied_at: string | null; created_at: string | null;
  apollo_enriched_at: string | null; headline: string | null; summary: string | null; notes: string | null;
  industry: string | null; website: string | null; domain: string | null; company_name: string | null;
}
interface Lookup { target_id: string; outcome: string | null; evidence: string | null }
interface Proof { candidate?: string; checked_at?: string; detail?: { discovery?: string; published_on?: string; proof?: { url?: string; seen_at?: string } } }

const connection = (t: Target) => t.last_replied_at ? "Replied" : t.message_sent_at ? "Messaged" : t.degree === 1 ? "Connected" : t.connection_requested_at ? "Request sent" : "Not contacted";

/** Candidate addresses and evidence come only from the lookups this operator started, like the download of one lookup. */
export function contactSheet(db: DB, ids: string[], userId: string): Sheet {
  const chosen = JSON.stringify(ids), inChosen = "IN (SELECT value FROM json_each(?))";
  const targets = db.prepare(
    `SELECT t.*, COALESCE(c.industry, t.company_industry) industry, c.website, c.domain, c.name company_name
     FROM targets t LEFT JOIN companies c ON c.id = t.company_id WHERE t.id ${inChosen} ${ORDER}`).all(chosen) as Target[];

  const lists = new Map<string, string[]>();
  for (const row of db.prepare(`SELECT lt.target_id id, l.name FROM list_targets lt JOIN lists l ON l.id = lt.list_id WHERE lt.target_id ${inChosen} ORDER BY l.name`).all(chosen) as { id: string; name: string }[]) {
    lists.set(row.id, [...lists.get(row.id) ?? [], row.name]);
  }
  const synced = new Map((db.prepare(`SELECT target_id id, max(observed_at) at FROM account_relationships WHERE target_id ${inChosen} GROUP BY target_id`).all(chosen) as { id: string; at: string }[]).map(r => [r.id, r.at]));
  const test = new Set((db.prepare(TEST_CONTACTS).all() as { target_id: string }[]).map(r => r.target_id));
  const lookups = new Map<string, Lookup[]>();
  if (has(db, "enrichment_items")) {
    for (const row of db.prepare(
      `SELECT i.target_id, i.outcome, i.evidence FROM enrichment_items i JOIN enrichment_jobs j ON j.id = i.job_id
       WHERE j.user_id = ? AND i.target_id ${inChosen} AND i.outcome IS NOT NULL ORDER BY j.started_at DESC, i.rowid DESC`).all(userId, chosen) as Lookup[]) {
      lookups.set(row.target_id, [...lookups.get(row.target_id) ?? [], row]);
    }
  }

  const rows = targets.map(t => {
    const own = (lookups.get(t.id) ?? []).map(l => ({ outcome: l.outcome, proof: l.evidence ? JSON.parse(l.evidence) as Proof : null }));
    const candidates = [...new Set(own.filter(l => l.outcome !== "verified").map(l => l.proof?.candidate?.toLowerCase()).filter((c): c is string => !!c && c !== t.email?.toLowerCase()))];
    const latest = own[0]?.proof, detail = latest?.detail;
    const source = [t.apollo_enriched_at ? "Apollo" : "", own.length ? `Email lookup${detail?.discovery ? `: ${FOUND[detail.discovery] ?? detail.discovery}` : ""}` : ""].filter(Boolean).join("; ");
    const profile = t.linkedin_url && !t.linkedin_url.includes("/sales/") ? t.linkedin_url : "";
    return [
      t.full_name ?? [t.first_name, t.last_name].filter(Boolean).join(" "), t.first_name, t.last_name, t.title, t.company ?? t.company_name, t.industry, t.website, t.domain, t.location, t.city, t.country,
      t.email, t.email ? EMAIL_STATUS[t.email_status ?? ""] ?? "Not checked" : "", candidates[0], candidates[1], candidates[2], t.phone, profile, t.sales_nav_url, connection(t), t.degree,
      t.connection_requested_at, t.connected_at, t.message_sent_at, t.last_replied_at, t.email_replied_at, (lists.get(t.id) ?? []).join("; "), t.created_at, synced.get(t.id),
      source, detail?.proof?.url ?? detail?.published_on, detail?.proof?.seen_at, latest?.checked_at ?? t.apollo_enriched_at, t.headline, t.summary, t.notes, test.has(t.id) ? "Yes" : "No",
    ].map(text);
  });
  return { header: CONTACT_COLUMNS, rows };
}

export const COMPANY_COLUMNS = ["Company", "Company domain", "Company website", "Industry", "Location", "City", "Country", "LinkedIn URL", "Phone", "Employees", "Founded", "Contacts", "Contact names", "Source lists", "Added (UTC)", "Notes"];

export function companySheet(db: DB, ids: string[]): Sheet {
  const chosen = JSON.stringify(ids);
  const companies = db.prepare("SELECT * FROM companies WHERE id IN (SELECT value FROM json_each(?)) ORDER BY name COLLATE NOCASE").all(chosen) as Record<string, unknown>[];
  const people = new Map<string, string[]>(), lists = new Map<string, Set<string>>();
  for (const p of db.prepare("SELECT company_id, full_name FROM targets WHERE company_id IN (SELECT value FROM json_each(?)) ORDER BY full_name COLLATE NOCASE").all(chosen) as { company_id: string; full_name: string | null }[]) {
    people.set(p.company_id, [...people.get(p.company_id) ?? [], p.full_name ?? "Unnamed"]);
  }
  for (const row of db.prepare(
    `SELECT DISTINCT t.company_id, l.name FROM targets t JOIN list_targets lt ON lt.target_id = t.id JOIN lists l ON l.id = lt.list_id
     WHERE t.company_id IN (SELECT value FROM json_each(?)) ORDER BY l.name`).all(chosen) as { company_id: string; name: string }[]) {
    lists.set(row.company_id, (lists.get(row.company_id) ?? new Set()).add(row.name));
  }
  const rows = companies.map(c => {
    const id = String(c.id), names = people.get(id) ?? [];
    return [c.name, c.domain, c.website, c.industry, c.location, c.city, c.country, c.linkedin_url, c.phone, c.employee_count, c.founded_year,
      names.length, names.join("; "), [...lists.get(id) ?? []].join("; "), c.created_at, c.notes].map(text);
  });
  return { header: COMPANY_COLUMNS, rows };
}

/** The mark at the start of a CSV file makes Excel read accents and Arabic correctly. A value that looks like a formula stays text. */
export function fileOf(sheet: Sheet, format: ExportFormat, name: string): { body: Buffer; type: string } {
  if (format === "xlsx") return { body: workbook(name, [sheet.header, ...sheet.rows]), type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" };
  return { body: Buffer.from("\uFEFF" + Papa.unparse({ fields: sheet.header, data: sheet.rows }, { escapeFormulae: true })), type: "text/csv; charset=utf-8" };
}

/** For the Activity page: what was downloaded and how much of it, never who or what was in it. */
export function recordExport(db: DB, userId: string, kind: ExportKind, format: ExportFormat, scope: Selection["scope"], records: number, appRevision: string | null): void {
  db.prepare("INSERT INTO data_exports (id, user_id, kind, format, scope, records, app_revision) VALUES (?, ?, ?, ?, ?, ?, ?)").run(randomUUID(), userId, kind, format, scope, records, appRevision);
}
