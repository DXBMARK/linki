import { operatorOnly } from "@/lib/operator-local";
import type { NextApiRequest, NextApiResponse } from "next";
import { getDb } from "@/lib/db";

export default function handler(req: NextApiRequest, res: NextApiResponse) {
  const db = getDb();
  const id = req.query.id as string;

  if (req.method === "GET") {
    const t = db.prepare("SELECT * FROM templates WHERE id = ?").get(id);
    if (!t) return res.status(404).json({ error: "Not found" });
    return res.json(t);
  }

  if (req.method === "PUT") {
    const { name, body } = req.body;
    db.prepare(
      "UPDATE templates SET name = COALESCE(?, name), body = COALESCE(?, body) WHERE id = ?"
    ).run(name, body, id);
    return res.json(db.prepare("SELECT * FROM templates WHERE id = ?").get(id));
  }

  if (req.method === "DELETE") {
    if (operatorOnly() && (db.prepare("SELECT 1 FROM workflow_steps WHERE template_id = ?").get(id) ||
         db.prepare("SELECT 1 FROM workflow_step_templates WHERE template_id = ?").get(id)))
      return res.status(409).json({error:"Template is used by a workflow step"});
    db.prepare("DELETE FROM templates WHERE id = ?").run(id);
    return res.status(204).end();
  }

  res.setHeader("Allow", ["GET", "PUT", "DELETE"]);
  res.status(405).end();
}
