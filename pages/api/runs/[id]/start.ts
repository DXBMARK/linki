import type { NextApiRequest, NextApiResponse } from "next";
import { getDb } from "@/lib/db";
import { campaignStartProblem } from "@/lib/linkedin/activation";
import { ensureGlobalRunnerStarted } from "@/lib/linkedin/runner";

export default function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "POST") return res.status(405).end();

  const db = getDb();
  const id = req.query.id as string;

  const run = db.prepare("SELECT status, account_id FROM runs WHERE id = ?").get(id) as { status: string; account_id: string | null } | undefined;
  if (!run) return res.status(404).json({ error: "Run not found" });
  if (run.status === "running") return res.status(400).json({ error: "Run already running" });
  const problem = campaignStartProblem(db, run.account_id);
  if (problem) return res.status(409).json({ error: "account_not_signed_in", message: problem });

  db.prepare(
    "UPDATE runs SET status = 'running', started_at = COALESCE(started_at, datetime('now')) WHERE id = ?"
  ).run(id);

  ensureGlobalRunnerStarted();

  return res.json({ ok: true });
}
