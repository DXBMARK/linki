import type { NextApiRequest, NextApiResponse } from "next";
import { getDb } from "@/lib/db";
import { getDailyImportCap, importedToday } from "@/lib/import-jobs";
import { JobRefused, latestJob, openJob } from "@/lib/linkedin/browser-jobs";
import { extensionVersion, leadListUrl } from "@/lib/linkedin/browser-leads";
import { operatorId } from "@/lib/operator";

/** GET: the list's latest browser import and sync. POST: start one, or continue the unfinished one. */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "GET" && req.method !== "POST") {
    res.setHeader("Allow", ["GET", "POST"]);
    return res.status(405).end();
  }
  res.setHeader("Cache-Control", "private, no-store");
  const db = getDb();
  const listId = req.query.id as string;
  if (req.method === "GET") {
    if (!db.prepare("SELECT 1 FROM lists WHERE id = ?").get(listId)) return res.status(404).json({ error: "List not found." });
    return res.json({ import: latestJob(db, listId, "import"), sync: latestJob(db, listId, "sync") });
  }
  const userId = await operatorId(req);
  if (!userId) return res.status(403).json({ error: "Only a signed-in operator can read a list in the browser." });
  const { kind, url, account_id: accountId, extension_version: extension } = (req.body ?? {}) as Record<string, unknown>;
  const listUrl = leadListUrl(url);
  if (kind !== "import" && kind !== "sync") return res.status(400).json({ error: "Choose import or sync." });
  if (!listUrl) return res.status(400).json({ error: "Paste the link of a Sales Navigator lead list: https://www.linkedin.com/sales/lists/people/..." });
  if (typeof accountId !== "string") return res.status(400).json({ error: "Choose the LinkedIn account." });
  const remaining = getDailyImportCap(db) - importedToday(db);
  if (kind === "import" && remaining < 1) return res.status(429).json({ error: "Today's import limit is used up. Continue tomorrow." });
  try {
    const { job, profile } = openJob(db, { kind, listId, accountId, userId, url: listUrl, extension: extensionVersion(extension) });
    return res.json({ job, profile, remaining: kind === "import" ? remaining : null });
  } catch (error) {
    if (error instanceof JobRefused) return res.status(error.status).json({ error: error.message });
    throw error;
  }
}
