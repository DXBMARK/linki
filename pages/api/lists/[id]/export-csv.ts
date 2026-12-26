import type { NextApiRequest, NextApiResponse } from "next";
import Papa from "papaparse";
import { getDb } from "@/lib/db";
import { LIST_ORDER } from "@/lib/list-order";

const fields = ["linkedin_url", "sales_nav_url", "email", "first_name", "last_name", "title", "company", "location", "city", "country", "phone", "headline", "summary", "notes"] as const;
export default function handler(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader("Cache-Control", "private, no-store");
  if (req.method !== "GET") { res.setHeader("Allow", "GET"); return res.status(405).end(); }
  const id = req.query.id;
  if (typeof id !== "string") return res.status(400).json({error: "Invalid list ID"});
  const db = getDb();
  if (!db.prepare("SELECT id FROM lists WHERE id = ?").get(id)) return res.status(404).json({error:"List not found"});
  const rows = db.prepare("SELECT " + fields.map(field => "t." + field).join(", ") +
    " FROM targets t JOIN list_targets lt ON lt.target_id = t.id WHERE lt.list_id = ? " + LIST_ORDER + " LIMIT 20001").all(id);
  if (rows.length > 20000) return res.status(413).json({error:"Export exceeds 5000 rows"});
  const data = (rows as Record<string, unknown>[]).map(row=>fields.map(field=>row[field] ?? ""));
  const csv = Papa.unparse({fields:[...fields],data}, {escapeFormulae:true});
  res.setHeader("Content-Type","text/csv; charset=utf-8");
  res.setHeader("Content-Disposition",'attachment; filename="linki-contacts.csv"');
  return res.status(200).send(csv);
}
