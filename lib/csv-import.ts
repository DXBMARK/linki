import Papa from "papaparse";
import type DatabaseType from "better-sqlite3";
import { randomUUID } from "crypto";
import { linkNewContacts } from "./company-link.ts";

type DB = DatabaseType.Database;

// User-fillable target fields — everything else on `targets` (URNs, JSON blobs,
// enrichment timestamps, apollo/automation internals) is system-owned and not
// importable. Mirrors the PATCH /api/targets/[id] editable set.
const EDITABLE_FIELDS = [
  "first_name", "last_name", "title", "company", "location",
  "city", "country", "phone", "headline", "summary", "notes",
] as const;
type EditableField = (typeof EDITABLE_FIELDS)[number];

// One template covers every case: a pure LinkedIn list, a pure email list (incl.
// generic inboxes like info@company.com), or an export that already has both
// (e.g. a list exported from another tool). Each row just needs linkedin_url
// and/or email filled in — whatever the contact actually has.
const TEMPLATE_COLUMNS = ["linkedin_url", "sales_nav_url", "email", ...EDITABLE_FIELDS] as const;

const SAMPLE_VALUES: Record<EditableField, string> = {
  first_name: "Jane",
  last_name: "Doe",
  title: "Head of Marketing",
  company: "Acme Inc",
  location: "Berlin, Germany",
  city: "Berlin",
  country: "Germany",
  phone: "+49 30 1234567",
  headline: "Head of Marketing @ Acme Inc",
  summary: "10+ years in B2B SaaS marketing.",
  notes: "Met at SaaStr 2026",
};

export function buildCsvTemplate(): string {
  const sample = TEMPLATE_COLUMNS.map((c) =>
    c === "linkedin_url" ? "https://www.linkedin.com/in/example-profile/" :
    c === "sales_nav_url" ? "" :
    c === "email" ? "jane@acme.com" :
    SAMPLE_VALUES[c as EditableField]
  );
  return Papa.unparse({ fields: [...TEMPLATE_COLUMNS], data: [sample] });
}

export interface CsvImportResult {
  imported: number;
  updated: number;
  skipped: number;
  errors: string[];
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const MAX_CSV_BYTES = 2 * 1024 * 1024;
const MAX_CSV_ROWS = 5000;

function validLinkedInReference(raw: string, kind: "profile" | "sales"): string | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 2048 || /[\u0000-\u0020\u007f]/.test(trimmed)) return null;
  try {
    const url = new URL(trimmed);
    if (url.protocol !== "https:" || url.username || url.password || url.port ||
        !["linkedin.com", "www.linkedin.com"].includes(url.hostname)) return null;
    if (kind === "profile" ? !/^\/in\/[^/]+\/?$/.test(url.pathname) : !/^\/sales\/[^/]/.test(url.pathname)) return null;
    return trimmed;
  } catch { return null; }
}
function normalizeLinkedinUrl(raw: string): string | null {
  return validLinkedInReference(raw, "profile");
}

interface ParsedRow {
  linkedin_url: string | null;
  sales_nav_url: string | null;
  email: string | null;
  full_name: string | null;
  fields: Record<EditableField, string | null>;
}

function get(row: Record<string, string>, key: string): string | null {
  const v = row[key];
  const t = typeof v === "string" ? v.trim() : "";
  return t.length > 0 ? t : null;
}

export function importCsv(db: DB, listId: string, csvText: string): CsvImportResult {
  if (Buffer.byteLength(csvText, "utf8") > MAX_CSV_BYTES) {
    return { imported: 0, updated: 0, skipped: 0, errors: ["CSV exceeds 2 MiB limit"] };
  }
  const parsed = Papa.parse<Record<string, string>>(csvText, {
    header: true,
    skipEmptyLines: true,
    transformHeader: (h) => h.trim().toLowerCase().replace(/\s+/g, "_"),
  });

  if (parsed.errors.length || parsed.meta.renamedHeaders && Object.keys(parsed.meta.renamedHeaders).length) {
    return { imported: 0, updated: 0, skipped: 0, errors: ["Malformed CSV or duplicate headers"] };
  }
  if (parsed.data.length > MAX_CSV_ROWS) {
    return { imported: 0, updated: 0, skipped: 0, errors: ["CSV exceeds 5000 data rows"] };
  }
  const errors: string[] = [];
  let imported = 0;
  let updated = 0;
  let skipped = 0;

  const rows: ParsedRow[] = [];
  parsed.data.forEach((raw, idx) => {
    const rowNum = idx + 2; // header is row 1
    const fields = Object.fromEntries(EDITABLE_FIELDS.map((f) => [f, get(raw, f)])) as Record<EditableField, string | null>;
    if (Object.values(fields).some(value => value !== null && value.length > 8192)) { errors.push(`Row ${rowNum}: field exceeds size limit`); return; }
    const full_name = [fields.first_name, fields.last_name].filter(Boolean).join(" ") || null;

    const rawUrl = get(raw, "linkedin_url");
    const linkedin_url = rawUrl ? normalizeLinkedinUrl(rawUrl) : null;
    if (rawUrl && !linkedin_url) { errors.push(`Row ${rowNum}: invalid LinkedIn profile URL`); return; }

    const rawSalesUrl = get(raw, "sales_nav_url");
    const sales_nav_url = rawSalesUrl ? validLinkedInReference(rawSalesUrl, "sales") : null;
    if (rawSalesUrl && !sales_nav_url) { errors.push(`Row ${rowNum}: invalid Sales Navigator URL`); return; }

    const rawEmail = get(raw, "email");
    let email: string | null = null;
    if (rawEmail) {
      if (rawEmail.length > 254 || !EMAIL_RE.test(rawEmail)) { errors.push(`Row ${rowNum}: invalid email`); return; }
      email = rawEmail.toLowerCase();
    }

    if (!linkedin_url && !email) {
      errors.push(`Row ${rowNum}: needs at least a linkedin_url or an email`);
      return;
    }

    rows.push({ linkedin_url, sales_nav_url, email, full_name, fields });
  });

  const editableCols = [...EDITABLE_FIELDS, "full_name", "sales_nav_url"] as const;

  const insertByLinkedin = db.prepare(`
    INSERT INTO targets (id, linkedin_url, email, sales_nav_url, full_name, ${EDITABLE_FIELDS.join(", ")})
    VALUES (?, ?, ?, ?, ?, ${EDITABLE_FIELDS.map(() => "?").join(", ")})
    ON CONFLICT(linkedin_url) DO UPDATE SET
      email = COALESCE(excluded.email, targets.email),
      ${editableCols.map((c) => `${c} = COALESCE(excluded.${c}, targets.${c})`).join(",\n      ")}
  `);
  const findByLinkedin = db.prepare("SELECT id FROM targets WHERE linkedin_url = ?");
  const findByEmail = db.prepare("SELECT id FROM targets WHERE email = ? LIMIT 1");
  const insertByEmail = db.prepare(`
    INSERT INTO targets (id, email, full_name, ${EDITABLE_FIELDS.join(", ")}, sales_nav_url)
    VALUES (?, ?, ?, ${EDITABLE_FIELDS.map(() => "?").join(", ")}, ?)
  `);
  const updateByEmail = db.prepare(`
    UPDATE targets SET
      ${editableCols.map((c) => `${c} = COALESCE(?, ${c})`).join(",\n      ")}
    WHERE id = ?
  `);
  const linkToList = db.prepare("INSERT OR IGNORE INTO list_targets (list_id, target_id) VALUES (?, ?)");

  const created: string[] = [];
  db.transaction(() => {
    for (const row of rows) {
      let targetId: string;
      let isNew: boolean;
      const fieldValues = EDITABLE_FIELDS.map((f) => row.fields[f]);

      if (row.linkedin_url) {
        const existing = findByLinkedin.get(row.linkedin_url) as { id: string } | undefined;
        isNew = !existing;
        targetId = existing?.id ?? randomUUID();
        insertByLinkedin.run(targetId, row.linkedin_url, row.email, row.sales_nav_url, row.full_name, ...fieldValues);
      } else {
        const existing = findByEmail.get(row.email) as { id: string } | undefined;
        isNew = !existing;
        if (existing) {
          targetId = existing.id;
          updateByEmail.run(...fieldValues, row.full_name, row.sales_nav_url, targetId);
        } else {
          targetId = randomUUID();
          insertByEmail.run(targetId, row.email, row.full_name, ...fieldValues, row.sales_nav_url);
        }
      }

      if (isNew) created.push(targetId);
      const linkResult = linkToList.run(listId, targetId);
      if (linkResult.changes > 0) {
        if (isNew) imported++; else updated++;
      } else {
        skipped++; // already in this list, no changes
      }
    }
    linkNewContacts(db, created);
  })();

  return { imported, updated, skipped, errors };
}

/** Keeps what one file import did, so the Activity page can show it. Row numbers only, never names. */
export function recordCsvImport(db: DB, listId: string, userId: string, result: CsvImportResult, appRevision: string | null): void {
  const rejected = result.errors.filter((e) => e.startsWith("Row ")).length;
  const more = result.errors.length > 3 ? ` And ${result.errors.length - 3} more.` : "";
  db.prepare(
    `INSERT INTO csv_imports (id, list_id, user_id, row_count, added, updated, already, rejected, error, app_revision) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(randomUUID(), listId, userId, result.imported + result.updated + result.skipped + rejected, result.imported, result.updated, result.skipped, rejected,
    result.errors.length ? `${result.errors.slice(0, 3).join(". ")}.${more}` : null, appRevision);
}
