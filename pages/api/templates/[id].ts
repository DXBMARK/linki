import type { NextApiRequest, NextApiResponse } from "next";
import { getDb } from "@/lib/db";
import { variableProblem } from "@/lib/template";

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
    const problem = variableProblem(body);
    if (problem) return res.status(400).json({ error: problem });
    db.prepare(
      "UPDATE templates SET name = COALESCE(?, name), body = COALESCE(?, body) WHERE id = ?"
    ).run(name, body, id);
    return res.json(db.prepare("SELECT * FROM templates WHERE id = ?").get(id));
  }

  if (req.method === "DELETE") {
    // Deleting it would leave that step without a text.
    const used = db.prepare(`SELECT w.name FROM workflow_steps s JOIN workflows w ON w.id = s.workflow_id
      WHERE s.template_id = ? OR s.id IN (SELECT step_id FROM workflow_step_templates WHERE template_id = ?) LIMIT 1`).get(id, id) as { name: string } | undefined;
    if (used) return res.status(409).json({ error: `The campaign ${used.name} uses this template. Remove it from the step first.` });
    db.prepare("DELETE FROM templates WHERE id = ?").run(id);
    return res.status(204).end();
  }

  res.setHeader("Allow", ["GET", "PUT", "DELETE"]);
  res.status(405).end();
}
