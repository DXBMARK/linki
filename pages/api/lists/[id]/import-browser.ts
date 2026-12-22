import type { NextApiRequest, NextApiResponse } from "next";
import { getDb } from "@/lib/db";
import { getDailyImportCap, importedToday } from "@/lib/import-jobs";
import { BROWSER_IMPORT_MAX, readBrowserImport } from "@/lib/linkedin/browser-leads";
import { saveBrowserImport } from "@/lib/linkedin/lead-store";

export const config = { api: { bodyParser: { sizeLimit: "2mb" } } };

/** Imports read by the Linki browser extension. GET says how many leads may still be imported today. */
export default function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "GET" && req.method !== "POST") {
    res.setHeader("Allow", ["GET", "POST"]);
    return res.status(405).end();
  }
  const db = getDb();
  const listId = req.query.id as string;
  if (!db.prepare("SELECT 1 FROM lists WHERE id = ?").get(listId)) return res.status(404).json({ error: "List not found" });
  if (db.prepare("SELECT 1 FROM list_imports WHERE list_id = ? AND status IN ('running','scheduled')").get(listId)) {
    return res.status(409).json({ error: "An import is already queued or running for this list" });
  }
  const limit = Math.min(BROWSER_IMPORT_MAX, Math.max(0, getDailyImportCap(db) - importedToday(db)));
  if (req.method === "GET") return res.json({ limit });

  const read = readBrowserImport(req.body);
  if (!read) return res.status(400).json({ error: "The leads sent by the browser were not in the expected form. Nothing was imported." });
  if (read.profiles.length > limit) return res.status(429).json({ error: `Only ${limit} more leads can be imported today. Nothing was imported.` });
  return res.json(saveBrowserImport(db, listId, read));
}
