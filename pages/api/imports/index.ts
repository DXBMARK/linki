import type { NextApiRequest, NextApiResponse } from "next";
import { getDb } from "@/lib/db";
import { deploymentProfile } from "@/lib/internal-eval-policy";
import { getDailyImportCap, importedToday } from "@/lib/import-jobs";

/** GET — all import jobs (active first), with list names, for the Jobs panel. */
export default function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "GET") {
    res.setHeader("Allow", ["GET"]);
    return res.status(405).end();
  }
  const db = getDb();

  const jobs = db.prepare(`SELECT * FROM (
    SELECT li.id, li.list_id, l.name AS list_name, li.status, li.phase,
           li.page, li.total_pages, li.count, li.total, li.imported, li.skipped, li.error,
           li.scheduled_for, li.start_page, li.batch_index, li.started_at, li.finished_at, li.source
    FROM list_imports li
    LEFT JOIN lists l ON l.id = li.list_id
    WHERE li.status IN ('running', 'scheduled')
       OR li.finished_at >= datetime('now', '-2 days')
    UNION ALL
    SELECT b.id, b.list_id, l.name, CASE WHEN b.status = 'running' AND b.updated_at < datetime('now', '-2 minutes') THEN 'paused' ELSE b.status END, 'browser',
           b.next_page - 1, (b.total + 24) / 25, (SELECT count(*) FROM browser_job_leads s WHERE s.job_id = b.id), b.total,
           (SELECT COALESCE(SUM(added), 0) FROM browser_job_batches p WHERE p.job_id = b.id),
           (SELECT COALESCE(SUM(matched - added), 0) FROM browser_job_batches p WHERE p.job_id = b.id), b.error,
           NULL, b.next_page, 1, b.started_at, b.finished_at, 'browser'
    FROM browser_jobs b
    LEFT JOIN lists l ON l.id = b.list_id
    WHERE b.kind = 'import' AND (b.status IN ('running', 'paused') OR b.finished_at >= datetime('now', '-2 days'))
    ) ORDER BY
      (status <> 'running') + (status NOT IN ('running', 'scheduled')), scheduled_for ASC, started_at DESC
  `).all();

  return res.json({
    jobs: deploymentProfile(process.env.LINKI_DEPLOYMENT_PROFILE) === "internal-operator"
      ? jobs.map(job => ({...(job as object), error:null})) : jobs,
    dailyCap: getDailyImportCap(db),
    importedToday: importedToday(db),
  });
}
