import { operatorOnly } from "@/lib/operator-local";
import type { NextApiRequest, NextApiResponse } from "next";
import { getDb } from "@/lib/db";

export default function handler(req: NextApiRequest, res: NextApiResponse) {
  const db = getDb();
  const id = req.query.id as string;

  if (req.method === "GET") {
    const workflow = db.prepare("SELECT * FROM workflows WHERE id = ?").get(id);
    if (!workflow) return res.status(404).json({ error: "not found" });
    const steps = db
      .prepare(
        `SELECT ws.*, t.name as template_name
         FROM workflow_steps ws
         LEFT JOIN templates t ON t.id = ws.template_id
         WHERE ws.workflow_id = ?
         ORDER BY ws.step_order`
      )
      .all(id);
    return res.json({ ...workflow as object, steps });
  }

  if (req.method === "PUT") {
    const { name, description, prompt, draft } = req.body;
    // draft: who a campaign that has not started is for, and which mailbox sends it. null once it has started.
    if (draft !== undefined) {
      if (draft !== null && (typeof draft !== "object" || Array.isArray(draft))) return res.status(400).json({ error: "The draft is not readable" });
      const text = (value: unknown) => (typeof value === "string" && value ? value : null);
      const texts = (value: unknown) => (Array.isArray(value) ? value.filter(v => typeof v === "string") : null);
      const kept = draft && { list_id: text(draft.list_id), target_ids: texts(draft.target_ids), account_id: text(draft.account_id), email_account_ids: texts(draft.email_account_ids) ?? [] };
      db.prepare("UPDATE workflows SET draft_json = ? WHERE id = ?").run(kept && JSON.stringify(kept), id);
    }
    // name/description: COALESCE so a rename-only request doesn't null them out
    // prompt: always update when present in body (even "" to clear it)
    if (prompt !== undefined) {
      db.prepare(
        "UPDATE workflows SET name = COALESCE(?, name), description = COALESCE(?, description), prompt = ? WHERE id = ?"
      ).run(name ?? null, description ?? null, prompt || null, id);
    } else {
      db.prepare(
        "UPDATE workflows SET name = COALESCE(?, name), description = COALESCE(?, description) WHERE id = ?"
      ).run(name ?? null, description ?? null, id);
    }
    return res.json(db.prepare("SELECT * FROM workflows WHERE id = ?").get(id));
  }

  if (req.method === "PATCH") {
    const { is_archived, is_test } = req.body;
    if (is_test !== undefined) db.prepare("UPDATE workflows SET is_test = ? WHERE id = ?").run(is_test ? 1 : 0, id);
    if (is_archived !== undefined) {
      db.prepare("UPDATE workflows SET is_archived = ? WHERE id = ?").run(is_archived ? 1 : 0, id);
    }
    return res.json(db.prepare("SELECT * FROM workflows WHERE id = ?").get(id));
  }

  if (req.method === "DELETE") {
    if (operatorOnly() && db.prepare("SELECT 1 FROM runs WHERE workflow_id = ?").get(id))
      return res.status(409).json({error:"This record has campaign history. Archive it or remove the reference first."});
    db.prepare("DELETE FROM runs WHERE workflow_id = ?").run(id);
    db.prepare("DELETE FROM workflows WHERE id = ?").run(id);
    return res.json({ ok: true });
  }

  res.status(405).end();
}
