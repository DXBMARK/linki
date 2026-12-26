import { operatorOnly, safeIds, signedReference } from "@/lib/operator-local";
import type { NextApiRequest, NextApiResponse } from "next";
import { getDb } from "@/lib/db";
import { randomUUID } from "crypto";
import { linkNewContacts } from "@/lib/company-link";
import type { ActiveFilter, FilterOp } from "@/components/ui/FilterBar";
import { buildFilterClause, searchClause } from "@/lib/contact-filter";

// Parse f[0][field], f[0][op], f[0][value], f[1][field], ... from query
function parseFilters(query: NextApiRequest["query"]): ActiveFilter[] {
  const filters: ActiveFilter[] = [];
  let i = 0;
  while (query[`f[${i}][field]`]) {
    const field = query[`f[${i}][field]`] as string;
    const op = query[`f[${i}][op]`] as FilterOp;
    const value = query[`f[${i}][value]`] as string | undefined;
    filters.push({ id: String(i), field, op, value });
    i++;
  }
  return filters;
}

export default function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method === "POST") {
    const db = getDb();
    const body = req.body as Record<string, unknown>;
    const list_id = body.list_id;
    if (operatorOnly() && list_id) {
      if (typeof list_id !== "string" || !safeIds([list_id])) return res.status(400).json({error:"Invalid list ID"});
      if (!db.prepare("SELECT 1 FROM lists WHERE id = ?").get(list_id)) return res.status(404).json({error:"List not found"});
      if (signedReference(db,"list_id",[list_id])) return res.status(409).json({error:"Signed list membership can only change through approved intake"});
    }
    // Columns a contact can be created with (everything else is owned by enrichment/automation)
    const COLS = [
      "linkedin_url", "sales_nav_url", "first_name", "last_name", "full_name", "title", "company",
      "location", "salutation", "email", "phone", "headline", "summary", "notes", "seniority", "timezone",
      "company_industry", "company_location",
    ];
    const vals: Record<string, string | null> = {};
    for (const c of COLS) {
      const v = body[c];
      vals[c] = typeof v === "string" && v.trim() ? v.trim() : null;
    }
    vals.full_name ??= [vals.first_name, vals.last_name].filter(Boolean).join(" ") || null;
    if (!vals.full_name) {
      return res.status(400).json({ error: "full_name (or first_name/last_name) is required" });
    }
    const id = randomUUID();
    try {
      db.transaction(() => {
        db.prepare(`INSERT INTO targets (id, ${COLS.join(", ")}) VALUES (?, ${COLS.map(() => "?").join(", ")})`)
          .run(id, ...COLS.map((c) => vals[c]));
        if (operatorOnly() && typeof list_id === "string" && list_id) {
          db.prepare("INSERT INTO list_targets (list_id, target_id) VALUES (?, ?)").run(list_id, id);
        }
        linkNewContacts(db, [id]);
      })();
    } catch (e: unknown) {
      if (e instanceof Error && e.message.includes("UNIQUE")) {
        return res.status(409).json({ error: "A contact with this LinkedIn URL already exists" });
      }
      throw e;
    }
    if (list_id && !operatorOnly()) {
      try {
        db.prepare("INSERT OR IGNORE INTO list_targets (list_id, target_id) VALUES (?, ?)").run(list_id, id);
      } catch { /* ignore */ }
    }
    return res.status(201).json(db.prepare("SELECT * FROM targets WHERE id = ?").get(id));
  }

  if (req.method === "DELETE") {
    const db = getDb();
    const { target_ids } = req.body as { target_ids?: string[] };
    if (operatorOnly() && !safeIds(target_ids)) return res.status(400).json({error:"Select at most 5000 valid contact IDs"});
    if (!Array.isArray(target_ids) || target_ids.length === 0) {
      return res.status(400).json({ error: "target_ids must be a non-empty array" });
    }
    if (signedReference(db,"target_id",target_ids)) return res.status(409).json({error:"A selected contact is part of signed intake evidence"});
    const placeholders = target_ids.map(() => "?").join(",");
    if (operatorOnly() && (db.prepare(`SELECT 1 FROM logs WHERE target_id IN (${placeholders}) LIMIT 1`).get(...target_ids) ||
      db.prepare(`SELECT 1 FROM run_profiles WHERE target_id IN (${placeholders}) LIMIT 1`).get(...target_ids)))
      return res.status(409).json({error:"At least one selected contact has campaign history; nothing was deleted"});
    // run_profiles/logs have no ON DELETE CASCADE — clear them first so the FK
    // constraint doesn't block the delete. run_profile_tracks cascade off run_profiles.
    const result = db.transaction(() => {
      db.prepare(`DELETE FROM run_profiles WHERE target_id IN (${placeholders})`).run(...target_ids);
      db.prepare(`DELETE FROM logs WHERE target_id IN (${placeholders})`).run(...target_ids);
      return db.prepare(`DELETE FROM targets WHERE id IN (${placeholders})`).run(...target_ids);
    })();
    return res.json({ deleted: result.changes });
  }

  if (req.method !== "GET") {
    res.setHeader("Allow", ["GET", "POST", "DELETE"]);
    return res.status(405).end();
  }

  const db = getDb();
  const { list_id, page = "0", limit = "50", search } = req.query;
  const offset = Number(page) * Number(limit);

  const found = searchClause(search);
  const { sql: filterSql, params: filterParams } = buildFilterClause(parseFilters(req.query));
  const extraWhere = found.sql + filterSql;
  const allExtraParams = [...found.params, ...filterParams];

  // ?full=1 → every column (used by the MCP); default stays a light list projection
  const SELECT = `SELECT ${req.query.full === "1" ? "t.*" : `t.id, t.linkedin_url, t.full_name, t.title, t.company, t.company_id, t.location,
          t.email, t.email_status, t.degree,
          t.connection_requested_at, t.connected_at, t.message_sent_at, t.last_replied_at,
          t.apollo_enriched_at, t.seniority, t.created_at`}
   FROM targets t`;

  let rows: unknown[];
  let total: number;

  if (list_id) {
    rows = db
      .prepare(
        `${SELECT}
         JOIN list_targets lt ON lt.target_id = t.id
         WHERE lt.list_id = ?${extraWhere}
         ORDER BY t.full_name ASC
         LIMIT ? OFFSET ?`
      )
      .all(list_id, ...allExtraParams, Number(limit), offset);
    total = (
      db
        .prepare(
          `SELECT COUNT(*) as c FROM targets t
           JOIN list_targets lt ON lt.target_id = t.id
           WHERE lt.list_id = ?${extraWhere}`
        )
        .get(list_id, ...allExtraParams) as { c: number }
    ).c;
  } else {
    // All contacts — including list-less ones (e.g. created via the MCP without a list_id).
    // Previously gated behind EXISTS(list_targets), which hid them entirely.
    const whereClause = extraWhere ? `WHERE 1=1${extraWhere}` : "";
    rows = db
      .prepare(
        `${SELECT}
         ${whereClause}
         ORDER BY t.full_name ASC
         LIMIT ? OFFSET ?`
      )
      .all(...allExtraParams, Number(limit), offset);
    total = (
      db
        .prepare(`SELECT COUNT(*) as c FROM targets t ${whereClause}`)
        .get(...allExtraParams) as { c: number }
    ).c;
  }

  return res.json({ contacts: rows, total });
}
