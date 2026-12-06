import { operatorOnly, safeIds, signedReference } from "@/lib/operator-local";
import type { NextApiRequest, NextApiResponse } from "next";
import { getDb } from "@/lib/db";

// POST /api/lists/[id]/move-targets
// body: { target_ids: string[], destination_list_id: string }
// Moves targets from source list to destination list (removes from source, adds to destination)
export default function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "POST") {
    res.setHeader("Allow", ["POST"]);
    return res.status(405).end();
  }

  const db = getDb();
  const sourceListId = req.query.id as string;
  const { target_ids, destination_list_id } = req.body as {
    target_ids: string[];
    destination_list_id: string;
  };
  if (operatorOnly() && (!safeIds(target_ids)||!safeIds([destination_list_id]))) return res.status(400).json({error:"Select valid source contacts and a destination list"});

  if (!Array.isArray(target_ids) || target_ids.length === 0)
    return res.status(400).json({ error: "target_ids must be a non-empty array" });
  if (!destination_list_id)
    return res.status(400).json({ error: "destination_list_id required" });
  if (destination_list_id === sourceListId)
    return res.status(400).json({ error: "Source and destination list are the same" });

  const dest = db.prepare("SELECT id FROM lists WHERE id = ?").get(destination_list_id);
  if (!dest) return res.status(404).json({ error: "Destination list not found" });

  const selected = [...new Set(target_ids)];
  const placeholders = selected.map(() => "?").join(",");
  if (operatorOnly()) {
    if (signedReference(db,"list_id",[sourceListId,destination_list_id])) return res.status(409).json({error:"Signed list membership can only change through approved intake"});
    const row=db.prepare(`SELECT COUNT(*) AS n FROM list_targets WHERE list_id=? AND target_id IN (${placeholders})`).get(sourceListId,...selected) as {n:number};
    if(row.n!==selected.length)return res.status(409).json({error:"At least one contact is not in the source list"});
  }

  db.transaction(() => {
    db.prepare(
      `DELETE FROM list_targets WHERE list_id = ? AND target_id IN (${placeholders})`
    ).run(sourceListId, ...selected);

    for (const tid of selected) {
      db.prepare(
        `INSERT OR IGNORE INTO list_targets (list_id, target_id) VALUES (?, ?)`
      ).run(destination_list_id, tid);
    }
  })();

  return res.json({ moved: selected.length });
}
