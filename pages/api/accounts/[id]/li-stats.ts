import type { NextApiRequest, NextApiResponse } from "next";
import { getDb } from "@/lib/db";
import { getSessionPage, saveSessionState } from "@/lib/linkedin/session";
import { scrapeLinkedInStats } from "@/lib/linkedin/li-stats";
import { createSyncJobs } from "@/lib/stats-sync-jobs";

const jobs = createSyncJobs();

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "POST" && req.method !== "GET") return res.status(405).end();
  res.setHeader("Cache-Control", "private, no-store");

  const accountId = req.query.id;
  if (typeof accountId !== "string") return res.status(400).json({ error: "Invalid account" });
  const db = getDb();
  const account = db.prepare("SELECT id, is_authenticated FROM accounts WHERE id = ?").get(accountId) as
    | { id: string; is_authenticated: number }
    | undefined;

  if (!account) return res.status(404).json({ error: "Account not found" });
  if (!account.is_authenticated) return res.status(400).json({ error: "Account not authenticated" });

  if (req.method === "GET") {
    if (typeof req.query.job !== "string") return res.status(400).json({ error: "Invalid job" });
    const job = jobs.get(accountId, req.query.job);
    return job ? res.status(200).json(job) : res.status(404).json({ error: "Sync job not found" });
  }

  const syncStats = async () => {
    let page;
    try {
      page = await getSessionPage(accountId);
      const stats = await scrapeLinkedInStats(page);
      await saveSessionState(accountId);
      db.prepare(`
      UPDATE accounts SET
        li_connections = ?, li_pending = ?, li_profile_views = ?,
        li_stats_synced_at = datetime('now')
      WHERE id = ?
    `).run(stats.connections, stats.pending, stats.profile_views, accountId);
      return stats;
    } finally {
      await page?.close().catch(() => {});
    }
  };

  const job = jobs.start(accountId, syncStats);
  if (job.state === "busy") return res.status(409).json({ error: "Another sync is running" });
  return res.status(202).json(job);
}

