import type { NextApiRequest, NextApiResponse } from "next";
import { getDb } from "@/lib/db";
import { campaignStartProblem } from "@/lib/linkedin/activation";
import { ensureGlobalRunnerStarted } from "@/lib/linkedin/runner";

export default function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "POST") return res.status(405).end();

  const db = getDb();
  const id = req.query.id as string;

  const run = db.prepare(`SELECT status, account_id, workflow_id, email_account_id IS NOT NULL OR EXISTS (SELECT 1 FROM run_profiles p WHERE p.run_id = runs.id AND p.email_account_id IS NOT NULL) mailbox
     FROM runs WHERE id = ?`
  ).get(id) as { status: string; account_id: string | null; workflow_id: string | null; mailbox: number } | undefined;
  if (!run) return res.status(404).json({ error: "Run not found" });
  if (run.status === "running") return res.status(400).json({ error: "Run already running" });
  const problem = campaignStartProblem(db, { workflowId: run.workflow_id, accountId: run.account_id, hasMailbox: run.mailbox === 1 });
  if (problem) return res.status(409).json({ error: "campaign_cannot_start", message: problem });

  db.prepare(
    "UPDATE runs SET status = 'running', started_at = COALESCE(started_at, datetime('now')) WHERE id = ?"
  ).run(id);

  ensureGlobalRunnerStarted();

  return res.json({ ok: true });
}
