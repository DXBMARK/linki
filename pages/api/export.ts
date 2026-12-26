import type { NextApiRequest, NextApiResponse } from "next";
import { getDb } from "@/lib/db";
import { MAX_EXPORT, companyIds, companySheet, contactIds, contactSheet, fileOf, recordExport, selection } from "@/lib/contact-export";
import { operatorId } from "@/lib/operator";
import { appRevision } from "@/lib/release";

// A chosen set can name many records, and a full file is larger than the usual limit of an answer.
export const config = { api: { bodyParser: { sizeLimit: "4mb" }, responseLimit: false } };

/** `format: "count"` says how many records a download would hold. The choice travels in the body, never in the address. */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "POST") { res.setHeader("Allow", ["POST"]); return res.status(405).end(); }
  res.setHeader("Cache-Control", "private, no-store");
  const userId = await operatorId(req);
  if (!userId) return res.status(403).json({ error: "Only a signed-in operator can export." });
  const { kind, format, includeTest } = req.body ?? {};
  const chosen = selection(req.body?.selection);
  if ((kind !== "contacts" && kind !== "companies") || !["count", "csv", "xlsx"].includes(format) || !chosen) return res.status(400).json({ error: "Choose what to export." });

  const db = getDb();
  const ids = kind === "contacts" ? contactIds(db, chosen, includeTest === true) : companyIds(db, chosen);
  if (format === "count") return res.json({ records: ids.length, limit: MAX_EXPORT });
  if (ids.length > MAX_EXPORT) return res.status(413).json({ error: `One file holds up to ${MAX_EXPORT.toLocaleString("en-GB")} records. Choose lists or filters and export in parts.` });
  if (!ids.length) return res.status(400).json({ error: "There is nothing to export." });

  const sheet = kind === "contacts" ? contactSheet(db, ids, userId) : companySheet(db, ids);
  const file = fileOf(sheet, format, kind === "contacts" ? "Contacts" : "Companies");
  recordExport(db, userId, kind, format, chosen.scope, sheet.rows.length, appRevision());
  res.setHeader("Content-Type", file.type);
  res.setHeader("Content-Disposition", `attachment; filename="linki-${kind}-${new Date().toISOString().slice(0, 10)}.${format}"`);
  return res.send(file.body);
}
