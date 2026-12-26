import type { NextApiRequest, NextApiResponse } from "next";
import { getDb } from "@/lib/db";
import { applyLinks, linkBatches, planLinks, undoLinks } from "@/lib/company-link";
import { operatorId } from "@/lib/operator";

/** GET shows what would be linked and changes nothing. POST links after a person has seen it, or takes a batch back. */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "GET" && req.method !== "POST") { res.setHeader("Allow", ["GET", "POST"]); return res.status(405).end(); }
  res.setHeader("Cache-Control", "private, no-store");
  const userId = await operatorId(req);
  if (!userId) return res.status(403).json({ error: "Only a signed-in operator can link contacts to companies." });
  const db = getDb();
  if (req.method === "GET") return res.json({ plan: planLinks(db), batches: linkBatches(db) });
  const { action, batch_id } = req.body ?? {};
  if (action === "apply") return res.json({ batch: applyLinks(db, userId) });
  if (action !== "undo" || typeof batch_id !== "string") return res.status(400).json({ error: "Choose apply or undo." });
  const undone = undoLinks(db, batch_id);
  return undone ? res.json(undone) : res.status(404).json({ error: "This step was already undone." });
}
