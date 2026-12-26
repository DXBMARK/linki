import { operatorOnly, signedReference } from "@/lib/operator-local";
import type { NextApiRequest, NextApiResponse } from "next";
import { getDb } from "@/lib/db";
import { LIST_ORDER } from "@/lib/list-order";

export default function handler(req: NextApiRequest, res: NextApiResponse) {
  const db = getDb();
  const id = req.query.id as string;

  if (req.method === "GET") {
    const list = db.prepare("SELECT * FROM lists WHERE id = ?").get(id);
    if (!list) return res.status(404).json({ error: "Not found" });
    const targets = db
      .prepare(
        `SELECT t.* FROM targets t
         JOIN list_targets lt ON lt.target_id = t.id
         WHERE lt.list_id = ?
         ${LIST_ORDER}`
      )
      .all(id);
    return res.json({ ...list, targets });
  }

  if (req.method === "PUT") {
    const { name, description } = req.body;
    db.prepare(
      "UPDATE lists SET name = COALESCE(?, name), description = COALESCE(?, description) WHERE id = ?"
    ).run(name, description, id);
    return res.json(db.prepare("SELECT * FROM lists WHERE id = ?").get(id));
  }

  if (req.method === "DELETE") {
    if (signedReference(db,"list_id",[id])) return res.status(409).json({error:"This record is part of signed intake evidence"});
    if (operatorOnly() && db.prepare("SELECT 1 FROM runs WHERE list_id = ?").get(id))
      return res.status(409).json({error:"This record has campaign history. Archive it or remove the reference first."});
    db.prepare("DELETE FROM runs WHERE list_id = ?").run(id);
    db.prepare("DELETE FROM lists WHERE id = ?").run(id);
    return res.status(204).end();
  }

  res.setHeader("Allow", ["GET", "PUT", "DELETE"]);
  res.status(405).end();
}
