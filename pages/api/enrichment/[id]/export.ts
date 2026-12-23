import type { NextApiRequest, NextApiResponse } from "next";
import Papa from "papaparse";
import { getDb } from "@/lib/db";
import { EnrichmentRefused, readEnrichment } from "@/lib/openenrich/jobs";
import { EXPORT_FIELDS, exportRows } from "@/lib/openenrich/labels";
import { operatorId } from "@/lib/operator";
import { workbook } from "@/lib/xlsx";

/** The outcome of one lookup, as CSV or XLSX. Only for the operator who started it. */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "GET") { res.setHeader("Allow", ["GET"]); return res.status(405).end(); }
  res.setHeader("Cache-Control", "private, no-store");
  const userId = await operatorId(req), format = req.query.format;
  if (!userId) return res.status(403).json({ error: "Only a signed-in operator can export addresses." });
  if (format !== "csv" && format !== "xlsx") return res.status(400).json({ error: "Choose csv or xlsx." });
  try {
    const rows = exportRows(readEnrichment(getDb(), req.query.id as string, userId).items);
    res.setHeader("Content-Disposition", `attachment; filename="linki-enrichment.${format}"`);
    if (format === "xlsx") {
      res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
      return res.send(workbook("Enrichment", [[...EXPORT_FIELDS], ...rows]));
    }
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    // The mark at the start makes Excel read accents and Arabic correctly.
    return res.send("\uFEFF" + Papa.unparse({ fields: [...EXPORT_FIELDS], data: rows }, { escapeFormulae: true }));
  } catch (error) {
    if (error instanceof EnrichmentRefused) return res.status(error.status).json({ error: error.message });
    throw error;
  }
}
