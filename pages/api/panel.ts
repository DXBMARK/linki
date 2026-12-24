import type { NextApiRequest, NextApiResponse } from "next";
import { listActivity } from "@/lib/activity";
import { getDb } from "@/lib/db";
import { latestJob } from "@/lib/linkedin/browser-jobs";
import { linkedinBrowserAutomationAvailable } from "@/lib/linkedin/access-policy";
import { enrichmentConfigured, finderState } from "@/lib/openenrich/server";
import { operatorId } from "@/lib/operator";
import { pilotMode } from "@/lib/pilot";

export interface PanelState {
  reading: boolean; pilot: boolean; finder: "ready" | "unreachable" | "off";
  accounts: { id: string; name: string; profile: string | null; numbers_read_at: string | null }[];
  lists: { id: string; name: string; members: number; account_id: string | null; linked: boolean }[];
  /** Newest first, at most one per list and kind. */
  latest: { list_id: string | null; kind: string; status: string; read: number | null; total: number | null; at: string; error: string | null }[];
}

/** What the extension's panel shows. Names of lists and accounts only: no contacts, no addresses, no keys. */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "GET") { res.setHeader("Allow", ["GET"]); return res.status(405).end(); }
  res.setHeader("Cache-Control", "private, no-store");
  const userId = await operatorId(req);
  if (!userId) return res.status(403).json({ error: "Only a signed-in operator can use the panel." });
  const db = getDb(), seen = new Set<string>(), latest: PanelState["latest"] = [];
  // A read whose browser went silent is paused, so that it does not hold back the next one.
  for (const { list_id } of db.prepare("SELECT DISTINCT list_id FROM browser_jobs WHERE status = 'running'").all() as { list_id: string }[]) latestJob(db, list_id);
  for (const a of listActivity(db, userId)) {
    const key = `${a.list?.id ?? a.account_key}|${a.kind}`;
    if (seen.has(key)) continue;
    seen.add(key);
    latest.push({ list_id: a.list?.id ?? null, kind: a.kind, status: a.status, read: a.counts.read ?? a.counts.checked ?? null, total: a.counts.on_linkedin ?? a.counts.selected ?? null, at: a.finished_at ?? a.started_at, error: a.error });
  }
  const finder = await finderState();
  const state: PanelState = {
    reading: linkedinBrowserAutomationAvailable(), pilot: pilotMode(), finder: !enrichmentConfigured() ? "off" : finder.database && finder.service !== "down" ? "ready" : "unreachable",
    accounts: db.prepare("SELECT id, name, li_profile profile, li_stats_synced_at numbers_read_at FROM accounts ORDER BY name").all() as PanelState["accounts"],
    lists: (db.prepare(
      `SELECT l.id, l.name, l.account_id, l.sales_nav_url IS NOT NULL linked, (SELECT count(*) FROM list_targets lt WHERE lt.list_id = l.id) members FROM lists l ORDER BY l.created_at DESC LIMIT 200`
    ).all() as (Omit<PanelState["lists"][number], "linked"> & { linked: number })[]).map(l => ({ ...l, linked: l.linked === 1 })),
    latest,
  };
  return res.json(state);
}
