import type { NextApiRequest, NextApiResponse } from "next";
import { listActivity, redacted } from "@/lib/activity";
import { getDb } from "@/lib/db";
import { operatorId } from "@/lib/operator";
import { pilotMode } from "@/lib/pilot";
import { appRevision } from "@/lib/release";

/** What was read, synced and looked up, newest first. `?format=receipts` downloads the same records without names. */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "GET") { res.setHeader("Allow", ["GET"]); return res.status(405).end(); }
  res.setHeader("Cache-Control", "private, no-store");
  const userId = await operatorId(req);
  if (!userId) return res.status(403).json({ error: "Only a signed-in operator can see the activity." });
  const activity = listActivity(getDb(), userId);
  if (req.query.format !== "receipts") return res.json({ activity });
  res.setHeader("Content-Disposition", 'attachment; filename="linki-receipts.json"');
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  return res.send(JSON.stringify({ made_at: new Date().toISOString(), environment: pilotMode() ? "pilot" : "normal", app_version: process.env.APP_VERSION ?? null, app_revision: appRevision(), receipts: activity.map(redacted) }, null, 2));
}
