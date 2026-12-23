import type { NextApiRequest, NextApiResponse } from "next";
import { getDb } from "@/lib/db";
import { EnrichmentRefused, latestEnrichment, previewEnrichment, startEnrichment, suggestEnrichment } from "@/lib/openenrich/jobs";
import { carryOn, enrichmentConfigured, enrichmentScope } from "@/lib/openenrich/server";
import { operatorId } from "@/lib/operator";

function chosenFrom(value: unknown): { id: string; domain?: string }[] | null {
  if (!Array.isArray(value) || value.length > 100) return null;
  const chosen = value.map(v => v as { id?: unknown; domain?: unknown } | null);
  return chosen.every(v => typeof v?.id === "string" && v.id.length <= 100 && (v.domain === undefined || (typeof v.domain === "string" && v.domain.length <= 500)))
    ? chosen.map(v => ({ id: v!.id as string, domain: v!.domain as string | undefined })) : null;
}

/** GET: this operator's latest address lookup in the list. POST: preview the selected contacts, or start with them. */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "GET" && req.method !== "POST") { res.setHeader("Allow", ["GET", "POST"]); return res.status(405).end(); }
  res.setHeader("Cache-Control", "private, no-store");
  const userId = await operatorId(req);
  if (!userId) return res.status(403).json({ error: "Only a signed-in operator can look up addresses." });
  const db = getDb(), listId = req.query.id as string;
  if (!db.prepare("SELECT 1 FROM lists WHERE id = ?").get(listId)) return res.status(404).json({ error: "List not found." });
  const available = enrichmentConfigured();
  if (req.method === "GET") return res.json({ available, job: latestEnrichment(db, listId, userId), suggested: available ? suggestEnrichment(db, listId, enrichmentScope()) : [] });
  if (!available) return res.status(503).json({ error: "The email finder is not connected on this server." });
  const { action, contacts, request_key: requestKey } = (req.body ?? {}) as Record<string, unknown>;
  const chosen = chosenFrom(contacts), scope = enrichmentScope();
  if (!chosen) return res.status(400).json({ error: "Select the contacts to look up." });
  try {
    if (action === "preview") return res.json({ contacts: previewEnrichment(db, listId, chosen, scope), max: scope.max });
    if (action !== "start") return res.status(400).json({ error: "Unknown step." });
    if (typeof requestKey !== "string" || !/^[0-9a-f-]{36}$/i.test(requestKey)) return res.status(400).json({ error: "Reload the page and try again." });
    const job = startEnrichment(db, { listId, userId, requestKey, chosen, scope });
    if (job.status !== "done") carryOn(db, job.id);
    return res.status(202).json({ job });
  } catch (error) {
    if (error instanceof EnrichmentRefused) return res.status(error.status).json({ error: error.message });
    throw error;
  }
}
