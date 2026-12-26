import type { NextApiRequest, NextApiResponse } from "next";
import { getDb } from "@/lib/db";
import { companyDomain } from "@/lib/company-domain";

export default function handler(req: NextApiRequest, res: NextApiResponse) {
  const db = getDb();
  const id = req.query.id as string;

  if (req.method === "GET") {
    const company = db.prepare("SELECT * FROM companies WHERE id = ?").get(id);
    if (!company) return res.status(404).json({ error: "not found" });
    const contacts = db
      .prepare("SELECT id, full_name, title, email, linkedin_url FROM targets WHERE company_id = ? ORDER BY full_name")
      .all(id);
    return res.json({ ...company as object, contacts });
  }

  if (req.method === "PUT") {
    const { name, industry, location, linkedin_url, website, notes } = req.body;
    // A domain is what recognises the company later, so it is kept in one form or not at all.
    const domain = companyDomain(req.body.domain);
    if (typeof req.body.domain === "string" && req.body.domain.trim() && !domain) return res.status(400).json({ error: "Enter the domain like this: acme.com" });
    const same = domain ? db.prepare("SELECT name FROM companies WHERE lower(replace(domain, 'www.', '')) = ? AND id <> ?").get(domain, id) as { name: string } | undefined : undefined;
    if (same) return res.status(409).json({ error: `${same.name} already has the domain ${domain}.` });
    db.prepare(`
      UPDATE companies SET
        name = COALESCE(?, name),
        domain = ?,
        industry = ?,
        location = ?,
        linkedin_url = ?,
        website = ?,
        notes = ?
      WHERE id = ?
    `).run(
      name ?? null, domain ?? null, industry ?? null,
      location ?? null, linkedin_url ?? null, website ?? null, notes ?? null,
      id
    );
    return res.json(db.prepare("SELECT * FROM companies WHERE id = ?").get(id));
  }

  if (req.method === "DELETE") {
    // Unlink contacts first, then delete company
    db.transaction(() => {
      db.prepare("UPDATE targets SET company_id = NULL WHERE company_id = ?").run(id);
      db.prepare("DELETE FROM companies WHERE id = ?").run(id);
    })();
    return res.json({ ok: true });
  }

  res.status(405).end();
}
