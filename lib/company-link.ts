import type DatabaseType from "better-sqlite3";
import { randomUUID } from "node:crypto";
import { companyDomain } from "./company-domain.ts";
import { TEST_CONTACTS } from "./test-contacts.ts";

// Contacts arrive with the name of their company as text. This connects that text to a company record, and only where
// there is one possible answer. Anything that could be two companies is left for a person to decide.

type DB = DatabaseType.Database;

export interface PlannedContact { id: string; name: string; company: string }
export interface PlannedCompany {
  key: string; name: string; action: "create" | "link" | "review";
  company_id: string | null; domain: string | null; reason: string | null; contacts: PlannedContact[];
}
export interface LinkPlan { companies: PlannedCompany[]; contacts: number; create: number; link: number; review: number; no_company: number; already: number }
export interface LinkBatch { id: string; made_at: string; undone_at: string | null; linked: number; created: number }
interface Changes { linked: { target_id: string; company_id: string }[]; created: { id: string; name: string; domain: string | null }[] }

/** One spelling of a name for comparing: case, spacing and punctuation do not make two companies. */
export const companyKey = (name: string) => name.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{M}\p{N}&]+/gu, " ").trim().replace(/\s+/g, " ");
const LEGAL_FORM = new Set(["ltd", "limited", "llc", "l", "c", "s", "p", "llp", "plc", "inc", "corp", "corporation", "gmbh", "ag", "sa", "bv", "pjsc", "psc", "fze", "fzco", "fzc", "dmcc", "co", "the", "spc"]);
/** What is left without "Ltd", "LLC" or a short name in brackets. Two names with the same rest may be one company. */
const coreKey = (name: string) => {
  const words = companyKey(name.replace(/\([^)]*\)/g, " ")).split(" ");
  return words.filter(word => !LEGAL_FORM.has(word)).join(" ") || words.join(" ");
};
const NOT_ONE_COMPANY = /^(self employed|selfemployed|freelance|freelancer|independent|independent consultant|confidential|stealth|stealth mode|stealth startup|retired|unemployed|student|n a|none|private|consultant|consulting|global|company|various)$/;

interface Unlinked { id: string; full_name: string | null; first_name: string | null; last_name: string | null; company: string }
interface Existing { id: string; name: string; domain: string | null }

const has = (db: DB, table: string) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table);

/** Websites that an email lookup confirmed for a company of this name. */
export function verifiedDomains(db: DB): Map<string, Set<string>> {
  const found = new Map<string, Set<string>>();
  if (!has(db, "enrichment_items")) return found;
  const rows = db.prepare("SELECT company, domain, outcome, website FROM enrichment_items WHERE COALESCE(company, '') <> ''").all() as { company: string; domain: string | null; outcome: string | null; website: string | null }[];
  for (const row of rows) {
    let domain: string | null = null;
    if (row.website) {
      const answer = JSON.parse(row.website) as { status?: string; domain?: string | null };
      if (answer.status === "found") domain = companyDomain(answer.domain);
    }
    // A confirmed address proves that the website it was looked up on belongs to the company.
    if (!domain && row.outcome === "verified") domain = companyDomain(row.domain);
    if (!domain) continue;
    const key = companyKey(row.company);
    found.set(key, (found.get(key) ?? new Set()).add(domain));
  }
  return found;
}

export function planLinks(db: DB, only?: string[]): LinkPlan {
  const restrict = only ? "AND t.id IN (SELECT value FROM json_each(?))" : "";
  // A contact that is arriving has no campaign history yet, so there is no test to leave out.
  const real = (column: string) => (only ? "1=1" : `${column} NOT IN (${TEST_CONTACTS})`);
  const params = only ? [JSON.stringify(only)] : [];
  const unlinked = db.prepare(
    `SELECT t.id, t.full_name, t.first_name, t.last_name, trim(t.company) company FROM targets t
     WHERE t.company_id IS NULL AND COALESCE(trim(t.company), '') <> '' AND ${real("t.id")} ${restrict} ORDER BY t.rowid`
  ).all(...params) as Unlinked[];
  // Every name that is in use counts when looking for another spelling, also outside the chosen contacts.
  const names = (db.prepare(`SELECT DISTINCT trim(company) company FROM targets WHERE COALESCE(trim(company), '') <> '' AND ${real("id")}`).all() as { company: string }[]).map(r => r.company);
  const existing = db.prepare("SELECT id, name, domain FROM companies").all() as Existing[];

  const spellings = new Map<string, Set<string>>();
  for (const name of [...names, ...existing.map(c => c.name)]) {
    const core = coreKey(name);
    spellings.set(core, (spellings.get(core) ?? new Set()).add(companyKey(name)));
  }
  const groups = new Map<string, Unlinked[]>();
  for (const person of unlinked) {
    const key = companyKey(person.company);
    const group = groups.get(key);
    if (group) group.push(person); else groups.set(key, [person]);
  }
  const domains = verifiedDomains(db);
  const companies = [...groups].map(([key, people]): PlannedCompany => {
    const counts = new Map<string, number>();
    for (const { company } of people) counts.set(company, (counts.get(company) ?? 0) + 1);
    const name = [...counts].sort((a, b) => b[1] - a[1])[0][0].replace(/\s+/g, " ");
    const contacts = people.map(p => ({ id: p.id, name: p.full_name ?? [p.first_name, p.last_name].filter(Boolean).join(" "), company: p.company }));
    const known = [...domains.get(key) ?? []], domain = known.length === 1 ? known[0] : null;
    const review = (reason: string): PlannedCompany => ({ key, name, action: "review", company_id: null, domain, reason, contacts });
    const same = existing.filter(c => companyKey(c.name) === key);

    if (NOT_ONE_COMPANY.test(key) || !key) return review("This does not name one company.");
    if (known.length > 1) return review("Email lookups found different websites for this name.");
    if (same.length > 1) return review("More than one company record has this name.");
    if ((spellings.get(coreKey(name))?.size ?? 0) > 1) return review("A similar name is also in use. They may or may not be one company.");
    const holder = domain ? existing.find(c => companyDomain(c.domain) === domain && companyKey(c.name) !== key) : undefined;
    if (holder) return review(`${holder.name} already has the domain ${domain}.`);
    if (same.length === 1) return { key, name: same[0].name, action: "link", company_id: same[0].id, domain, reason: null, contacts };
    if (contacts.some(c => companyKey(c.name) === key)) return review("The company has the same name as the person.");
    return { key, name, action: "create", company_id: null, domain, reason: null, contacts };
  }).sort((a, b) => a.name.localeCompare(b.name));

  const count = (action: PlannedCompany["action"]) => companies.filter(c => c.action === action).reduce((n, c) => n + c.contacts.length, 0);
  const one = (sql: string) => (db.prepare(sql).get() as { n: number }).n;
  return {
    companies, contacts: unlinked.length, create: companies.filter(c => c.action === "create").length, link: count("create") + count("link"), review: count("review"),
    no_company: one(`SELECT count(*) n FROM targets WHERE company_id IS NULL AND COALESCE(trim(company), '') = '' AND ${real("id")}`),
    already: one("SELECT count(*) n FROM targets WHERE company_id IS NOT NULL"),
  };
}

function write(db: DB, plan: LinkPlan): Changes {
  const changes: Changes = { linked: [], created: [] };
  const create = db.prepare("INSERT INTO companies (id, name, domain, website) VALUES (?, ?, ?, ?)");
  const link = db.prepare("UPDATE targets SET company_id = ? WHERE id = ? AND company_id IS NULL");
  for (const company of plan.companies) {
    if (company.action === "review") continue;
    let id = company.company_id;
    if (!id) {
      id = randomUUID();
      create.run(id, company.name, company.domain, company.domain ? `https://${company.domain}/` : null);
      changes.created.push({ id, name: company.name, domain: company.domain });
    }
    for (const contact of company.contacts) if (link.run(id, contact.id).changes) changes.linked.push({ target_id: contact.id, company_id: id });
  }
  return changes;
}

/** New contacts are connected as they arrive, inside the transaction that adds them. Contacts that were already there
 * change only when a person asks for it. */
export function linkNewContacts(db: DB, ids: string[]): void {
  if (ids.length) write(db, planLinks(db, ids));
}

/** Makes the planned links and keeps what was changed, so that it can be undone. */
export function applyLinks(db: DB, userId: string): LinkBatch {
  const id = randomUUID();
  db.transaction(() => {
    const changes = write(db, planLinks(db));
    if (changes.linked.length) db.prepare("INSERT INTO company_link_batches (id, user_id, changes) VALUES (?, ?, ?)").run(id, userId, JSON.stringify(changes));
  }).immediate();
  return linkBatches(db).find(b => b.id === id) ?? { id, made_at: "", undone_at: null, linked: 0, created: 0 };
}

export function linkBatches(db: DB): LinkBatch[] {
  return (db.prepare("SELECT id, made_at, undone_at, changes FROM company_link_batches ORDER BY made_at DESC, rowid DESC LIMIT 20").all() as { id: string; made_at: string; undone_at: string | null; changes: string }[])
    .map(row => { const c = JSON.parse(row.changes) as Changes; return { id: row.id, made_at: row.made_at, undone_at: row.undone_at, linked: c.linked.length, created: c.created.length }; });
}

/** Takes a batch back. A link that was changed since, or a company that somebody has worked on since, stays. */
export function undoLinks(db: DB, batchId: string): { unlinked: number; removed: number; kept: number } | null {
  return db.transaction(() => {
    const row = db.prepare("SELECT changes FROM company_link_batches WHERE id = ? AND undone_at IS NULL").get(batchId) as { changes: string } | undefined;
    if (!row) return null;
    const changes = JSON.parse(row.changes) as Changes;
    const unlink = db.prepare("UPDATE targets SET company_id = NULL WHERE id = ? AND company_id = ?");
    const unlinked = changes.linked.reduce((n, l) => n + unlink.run(l.target_id, l.company_id).changes, 0);
    const remove = db.prepare(
      `DELETE FROM companies WHERE id = ? AND name = ? AND domain IS ? AND industry IS NULL AND location IS NULL AND linkedin_url IS NULL AND notes IS NULL
         AND NOT EXISTS (SELECT 1 FROM targets WHERE company_id = companies.id)`);
    const removed = changes.created.reduce((n, c) => n + remove.run(c.id, c.name, c.domain).changes, 0);
    db.prepare("UPDATE company_link_batches SET undone_at = datetime('now') WHERE id = ?").run(batchId);
    return { unlinked, removed, kept: changes.created.length - removed };
  }).immediate();
}

/** Gives a company without a domain the one an email lookup confirmed. A domain that somebody entered is never replaced. */
export function fillCompanyDomains(db: DB): number {
  const domains = verifiedDomains(db);
  const companies = db.prepare("SELECT id, name, domain FROM companies").all() as Existing[];
  const taken = new Set(companies.map(c => companyDomain(c.domain)).filter(Boolean));
  const fill = db.prepare("UPDATE companies SET domain = ?, website = COALESCE(NULLIF(website, ''), ?) WHERE id = ? AND COALESCE(domain, '') = ''");
  let filled = 0;
  for (const company of companies) {
    const found = [...domains.get(companyKey(company.name)) ?? []];
    if (company.domain || found.length !== 1 || taken.has(found[0])) continue;
    filled += fill.run(found[0], `https://${found[0]}/`, company.id).changes;
    taken.add(found[0]);
  }
  return filled;
}
