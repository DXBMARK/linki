import type { NextApiRequest, NextApiResponse } from "next";
import { getDb } from "@/lib/db";
import { deploymentProfile } from "@/lib/internal-eval-policy";

export default function handler(req: NextApiRequest, res: NextApiResponse) {
  const db = getDb();
  const stepId = req.query.stepId as string;
  const workflowId = req.query.id as string;
  if (req.method === "PUT" || req.method === "DELETE") {
    const parent = db.prepare("SELECT 1 FROM workflow_steps WHERE id = ? AND workflow_id = ?").get(stepId, workflowId);
    if (!parent) return res.status(404).json({error:"Step not found in this workflow"});
    if (deploymentProfile(process.env.LINKI_DEPLOYMENT_PROFILE) === "internal-operator" &&
        db.prepare("SELECT 1 FROM runs WHERE workflow_id = ? AND status IN ('running','paused')").get(workflowId)) {
      return res.status(409).json({error:"Active campaigns are read-only in the internal workspace"});
    }
  }

  if (req.method === "PUT") {
    const { step_type, template_id, delay_seconds, step_order, connect_note, message_body, email_subject, email_body } = req.body;
    db.prepare(
      `UPDATE workflow_steps SET
        step_type = COALESCE(?, step_type),
        template_id = COALESCE(?, template_id),
        delay_seconds = COALESCE(?, delay_seconds),
        step_order = COALESCE(?, step_order),
        connect_note = ?,
        message_body = ?,
        email_subject = ?,
        email_body = ?
       WHERE id = ? AND workflow_id = ?`
    ).run(step_type ?? null, template_id ?? null, delay_seconds ?? null, step_order ?? null, connect_note ?? null, message_body ?? null, email_subject ?? null, email_body ?? null, stepId, workflowId);
    return res.json({ ok: true });
  }

  if (req.method === "DELETE") {
    db.prepare("DELETE FROM workflow_steps WHERE id = ? AND workflow_id = ?").run(stepId, workflowId);
    return res.json({ ok: true });
  }

  res.status(405).end();
}
