import { operatorOnly, safeIds, signedReference } from "@/lib/operator-local";
import type { NextApiRequest, NextApiResponse } from "next";
import { getDb } from "@/lib/db";

// DELETE /api/lists/[id]/targets  body: { target_ids: number[] }
// Removes targets from the list (list_targets rows only, does not delete the target itself)
export default function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "DELETE") {
    res.setHeader("Allow", ["DELETE"]);
    return res.status(405).end();
  }

  const db = getDb();
  const listId = req.query.id as string;
  const { target_ids } = req.body as { target_ids: string[] };
  if (operatorOnly() && !safeIds(target_ids)) return res.status(400).json({error:"Select at most 5000 valid contact IDs"});
  if (signedReference(db,"list_id",[req.query.id as string])) return res.status(409).json({error:"Signed list membership can only change through approved intake"});

  if (!Array.isArray(target_ids) || target_ids.length === 0) {
    return res.status(400).json({ error: "target_ids must be a non-empty array" });
  }

  const placeholders = target_ids.map(() => "?").join(",");
  const result = db
    .prepare(`DELETE FROM list_targets WHERE list_id = ? AND target_id IN (${placeholders})`)
    .run(listId, ...target_ids);

  return res.json({ removed: result.changes });
}
