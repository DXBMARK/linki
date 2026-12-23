import type { NextApiRequest, NextApiResponse } from "next";
import { getDb } from "@/lib/db";
import { getDailyImportCap, importedToday } from "@/lib/import-jobs";
import { confirmJob, JobRefused, pauseJob, stagedLeads, stageBatch } from "@/lib/linkedin/browser-jobs";
import { profileName, readBrowserBatch } from "@/lib/linkedin/browser-leads";
import { operatorId } from "@/lib/operator";

/** One step of a browser import or sync: a page of leads, the account check that lets pages through, or a pause. */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "POST") {
    res.setHeader("Allow", ["POST"]);
    return res.status(405).end();
  }
  const db = getDb();
  const id = req.query.id as string;
  const userId = await operatorId(req);
  if (!userId) return res.status(403).json({ error: "Only a signed-in operator can read a list in the browser." });
  const body = (req.body ?? {}) as Record<string, unknown>;
  try {
    if (body.action === "batch") {
      const batch = readBrowserBatch(body);
      if (!batch) return res.status(400).json({ error: "The leads sent by the browser were not in the expected form. Nothing was changed." });
      const { kind, waiting } = stagedLeads(db, id, userId);
      const room = getDailyImportCap(db) - importedToday(db) - waiting;
      if (kind === "import" && batch.profiles.length > room) return res.json({ stop: "limit" });
      stageBatch(db, id, userId, batch);
      return res.json({ ok: true });
    }
    if (body.action === "confirm") {
      const profile = profileName(body.profile);
      if (!profile || typeof body.last !== "boolean") return res.status(400).json({ error: "The LinkedIn account could not be checked. Nothing was changed." });
      return res.json({ job: confirmJob(db, id, userId, profile, body.last) });
    }
    if (body.action === "pause") return res.json({ job: pauseJob(db, id, userId, typeof body.reason === "string" ? body.reason : "Paused.") });
    return res.status(400).json({ error: "Unknown step." });
  } catch (error) {
    if (error instanceof JobRefused) return res.status(error.status).json({ error: error.message });
    throw error;
  }
}
