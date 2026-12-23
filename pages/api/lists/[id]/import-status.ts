import { operatorOnly } from "@/lib/operator-local";
import type { NextApiRequest, NextApiResponse } from "next";
import { getDb } from "@/lib/db";
import { getDailyImportCap } from "@/lib/import-jobs";
import { latestJob } from "@/lib/linkedin/browser-jobs";

export default function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "GET") {
    res.setHeader("Allow", ["GET"]);
    return res.status(405).end();
  }

  const db = getDb();
  const listId = req.query.id as string;
  const dailyCap = getDailyImportCap(db);

  // One attempt is a chain of batches that starts at batch 1; earlier attempts say nothing about this one.
  const batches = db.prepare(`
    SELECT id, status, phase, page, total_pages, count, total, imported, skipped, error,
           scheduled_for, start_page, batch_index, started_at, finished_at, source
    FROM list_imports
    WHERE list_id = ? AND rowid >= (SELECT MAX(rowid) FROM list_imports WHERE list_id = ? AND batch_index = 1)
    ORDER BY batch_index ASC, started_at DESC
  `).all(listId, listId) as Array<{
    id: string; status: string; phase: string | null; page: number; total_pages: number;
    count: number; total: number; imported: number; skipped: number; error: string | null;
    scheduled_for: string | null; start_page: number; batch_index: number;
    started_at: string; finished_at: string | null; source: string;
  }>;

  const browser = latestJob(db, listId, "import");
  if (browser && !(batches.length && batches.some((b) => b.started_at > browser.started_at))) {
    const { status, read: count, total, added: imported, matched, error, id, started_at, finished_at, next_page } = browser;
    return res.json({
      id, source: "browser", status, error: operatorOnly() ? null : error, count, total, imported, skipped: matched - imported,
      page: next_page - 1, total_pages: Math.ceil(total / 25), started_at, finished_at, dailyCap,
    });
  }
  if (batches.length === 0) return res.json({ status: "idle", dailyCap });

  // The "current" batch = running > scheduled > most recent — drives the old single-job UI
  const current =
    batches.find((b) => b.status === "running") ??
    batches.find((b) => b.status === "scheduled") ??
    batches.reduce((a, b) => (b.started_at > a.started_at ? b : a));

  // The daily cap + split-across-days plan is a LinkedIn-only concept — Apollo imports
  // page through the API in one uncapped job, so never show the cap banner for them.
  const isLinkedin = current.source === "linkedin";
  const total = batches.reduce((m, b) => Math.max(m, b.total || 0), 0);
  const importedSoFar = batches.reduce((s, b) => s + (b.imported || 0), 0);
  const remaining = total > 0 ? Math.max(0, total - importedSoFar) : 0;

  return res.json({
    ...current,
    ...(operatorOnly() ? {error:null} : {}),
    dailyCap,
    batches: operatorOnly() ? batches.map(b => ({...b,error:null})) : batches,
    // Plan summary: is this list being split across days? (LinkedIn only)
    plan: isLinkedin
      ? { total, importedSoFar, remaining, exceedsCap: total > dailyCap, dailyCap }
      : undefined,
  });
}
