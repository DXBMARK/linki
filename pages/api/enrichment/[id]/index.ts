import type { NextApiRequest, NextApiResponse } from "next";
import { getDb } from "@/lib/db";
import { EnrichmentRefused, readEnrichment } from "@/lib/openenrich/jobs";
import { carryOn, enrichmentConfigured } from "@/lib/openenrich/server";
import { operatorId } from "@/lib/operator";

/** GET: where a lookup stands. It also picks up work that a restart interrupted. POST: continue after an error. */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "GET" && req.method !== "POST") { res.setHeader("Allow", ["GET", "POST"]); return res.status(405).end(); }
  res.setHeader("Cache-Control", "private, no-store");
  const userId = await operatorId(req);
  if (!userId) return res.status(403).json({ error: "Only a signed-in operator can look up addresses." });
  const db = getDb();
  try {
    const job = readEnrichment(db, req.query.id as string, userId);
    if (req.method === "POST" && !enrichmentConfigured()) return res.status(503).json({ error: "The email finder is not connected on this server." });
    if (job.status === "error" && req.method === "POST") db.prepare("UPDATE enrichment_jobs SET status = 'queued', error = NULL WHERE id = ? AND status = 'error'").run(job.id);
    if (job.status === "queued" || job.status === "running" || (job.status === "error" && req.method === "POST")) carryOn(db, job.id);
    return res.json({ job: readEnrichment(db, job.id, userId) });
  } catch (error) {
    if (error instanceof EnrichmentRefused) return res.status(error.status).json({ error: error.message });
    throw error;
  }
}
