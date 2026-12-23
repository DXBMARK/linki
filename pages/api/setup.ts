import type { NextApiRequest, NextApiResponse } from "next";
import { getDb } from "@/lib/db";
import { linkedinBrowserAutomationAvailable } from "@/lib/linkedin/access-policy";
import { operatorId } from "@/lib/operator";
import { enrichmentConfigured, enrichmentReachable, enrichmentScope } from "@/lib/openenrich/server";
import { pilotMode } from "@/lib/pilot";

export interface SetupAccount {
  id: string; name: string; li_profile: string | null; server_session: boolean;
  li_stats_synced_at: string | null; li_stats_source: string | null; lists: number;
}
export interface SetupState { operator: { email: string } | null; reading: boolean; pilot: boolean; accounts: SetupAccount[]; finder: { configured: boolean; reachable: boolean; approved: number | null } }

/** What the Setup page shows. States only: no session values, addresses of leads or keys. */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "GET") { res.setHeader("Allow", ["GET"]); return res.status(405).end(); }
  res.setHeader("Cache-Control", "private, no-store");
  const db = getDb();
  const userId = await operatorId(req);
  const operator = userId ? db.prepare("SELECT email FROM users WHERE id = ?").get(userId) as SetupState["operator"] ?? null : null;
  const accounts = db.prepare(
    `SELECT a.id, a.name, a.li_profile, a.is_authenticated server_session, a.li_stats_synced_at, a.li_stats_source,
            (SELECT count(*) FROM lists l WHERE l.account_id = a.id) lists
     FROM accounts a ORDER BY a.name`
  ).all() as Array<Omit<SetupAccount, "server_session"> & { server_session: number }>;
  const state: SetupState = {
    finder: { configured: enrichmentConfigured(), reachable: await enrichmentReachable(), approved: enrichmentScope().approved?.length ?? null },
    operator, reading: linkedinBrowserAutomationAvailable(), pilot: pilotMode(),
    accounts: accounts.map(a => ({ ...a, server_session: a.server_session === 1 })),
  };
  return res.json(state);
}
