import { signedReference } from "@/lib/operator-local";
import type { NextApiRequest, NextApiResponse } from "next";
import { getDb } from "@/lib/db";
import { importCsv, recordCsvImport } from "@/lib/csv-import";
import { operatorId } from "@/lib/operator";
import { appRevision } from "@/lib/release";

export const config = { api: { bodyParser: { sizeLimit: "3mb" } } };

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "POST") {
    res.setHeader("Allow", ["POST"]);
    return res.status(405).end();
  }

  const db = getDb();
  const listId = req.query.id as string;
  if (signedReference(db,"list_id",[listId])) return res.status(409).json({error:"Signed list membership can only change through approved intake"});

  const list = db.prepare("SELECT id FROM lists WHERE id = ?").get(listId) as { id: string } | undefined;
  if (!list) return res.status(404).json({ error: "List not found" });

  const csv = req.body && typeof req.body === "object" ? req.body.csv : undefined;
  if (!csv || typeof csv !== "string" || !csv.trim()) {
    return res.status(400).json({ error: "csv content is required" });
  }

  if (Buffer.byteLength(csv, "utf8") > 2 * 1024 * 1024) return res.status(413).json({ error: "CSV exceeds 2 MiB limit" });
  const userId = await operatorId(req);
  const result = importCsv(db, listId, csv);
  if (userId) recordCsvImport(db, listId, userId, result, appRevision());
  res.json(result);
}
