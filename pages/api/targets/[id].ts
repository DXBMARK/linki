import { operatorOnly, signedReference } from "@/lib/operator-local";
import type { NextApiRequest, NextApiResponse } from "next";
import { getDb } from "@/lib/db";

export default function handler(req: NextApiRequest, res: NextApiResponse) {
  const db = getDb();
  const id = req.query.id as string;

  if (req.method === "GET") {
    const target = db.prepare("SELECT * FROM targets WHERE id = ?").get(id) as { company: string | null } | undefined;
    if (!target) return res.status(404).json({ error: "Not found" });

    const company = db.prepare("SELECT * FROM companies WHERE id = (SELECT company_id FROM targets WHERE id = ?)").get(id);
    const lists = db.prepare(`
      SELECT l.id, l.name FROM lists l
      INNER JOIN list_targets lt ON lt.list_id = l.id
      WHERE lt.target_id = ?
      ORDER BY l.name COLLATE NOCASE
    `).all(id);

    // `company` is the linked company record, so the name saved on the contact travels beside it.
    return res.json({ ...target, company: company ?? null, company_name: target.company, lists });
  }

  if (req.method === "PATCH") {
    if (signedReference(db,"target_id",[id])) return res.status(409).json({error:"This contact is part of signed intake evidence"});
    if (operatorOnly() && req.body?.email_status !== undefined) return res.status(400).json({error:"Verification status is produced by the verification pipeline"});
    const target = db.prepare("SELECT id FROM targets WHERE id = ?").get(id);
    if (!target) return res.status(404).json({ error: "Not found" });

    // Editable contact fields (CRM hygiene). Anything else is owned by enrichment/automation.
    const EDITABLE = [
      "first_name", "last_name", "full_name", "title", "company", "location",
      "salutation", "email", "phone", "headline", "summary", "notes", "timezone",
      "linkedin_url", "sales_nav_url", "seniority", "email_status", "company_industry", "company_location",
    ] as const;

    const body = req.body as Record<string, unknown>;
    const fields: string[] = [];
    const params: unknown[] = [];
    for (const col of EDITABLE) {
      if (body[col] !== undefined) {
        const v = body[col];
        fields.push(`${col} = ?`);
        params.push(typeof v === "string" ? (v.trim() || null) : v);
      }
    }
    // Which company this person belongs to. An empty name on the contact is filled, because {{company}} reads it.
    if (body.company_id !== undefined) {
      const company = body.company_id === null ? null : db.prepare("SELECT id, name FROM companies WHERE id = ?").get(typeof body.company_id === "string" ? body.company_id : "") as { id: string; name: string } | undefined;
      if (company === undefined) return res.status(404).json({ error: "This company no longer exists." });
      fields.push("company_id = ?"); params.push(company?.id ?? null);
      if (company && body.company === undefined) { fields.push("company = COALESCE(NULLIF(trim(company), ''), ?)"); params.push(company.name); }
    }
    if (fields.length === 0) return res.status(400).json({ error: "No editable fields provided" });
    params.push(id);
    try {
      db.prepare(`UPDATE targets SET ${fields.join(", ")} WHERE id = ?`).run(...params);
    } catch (e: unknown) {
      if (e instanceof Error && e.message.includes("UNIQUE")) {
        return res.status(409).json({ error: "A contact with this LinkedIn URL already exists" });
      }
      throw e;
    }

    return res.json(db.prepare("SELECT * FROM targets WHERE id = ?").get(id));
  }

  if (req.method === "DELETE") {
    if (signedReference(db,"target_id",[id])) return res.status(409).json({error:"This record is part of signed intake evidence"});
    if (operatorOnly() && (db.prepare("SELECT 1 FROM logs WHERE target_id = ?").get(id) ||
        db.prepare("SELECT 1 FROM run_profiles WHERE target_id = ?").get(id)))
      return res.status(409).json({error:"This contact has campaign history and cannot be deleted directly"});
    const target = db.prepare("SELECT id FROM targets WHERE id = ?").get(id);
    if (!target) return res.status(404).json({ error: "Not found" });
    // Some references (run_profiles, logs) have no ON DELETE CASCADE — clear them first so the
    // FK constraint doesn't block the delete. run_profile_tracks cascade off run_profiles.
    db.transaction(() => {
      db.prepare("DELETE FROM run_profiles WHERE target_id = ?").run(id);
      db.prepare("DELETE FROM logs WHERE target_id = ?").run(id);
      db.prepare("DELETE FROM targets WHERE id = ?").run(id);
    })();
    return res.json({ ok: true });
  }

  res.setHeader("Allow", ["GET", "PATCH", "DELETE"]);
  return res.status(405).end();
}
