import type { NextApiRequest, NextApiResponse } from "next";
import { getDb } from "@/lib/db";
import { extensionVersion } from "@/lib/linkedin/browser-leads";
import { readBrowserStats, saveBrowserStats } from "@/lib/linkedin/browser-stats";
import { operatorId } from "@/lib/operator";

/** Account counters read by the Linki browser extension in the operator's own LinkedIn tab. */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "POST") {
    res.setHeader("Allow", ["POST"]);
    return res.status(405).end();
  }
  const userId = await operatorId(req);
  if (!userId) return res.status(403).json({ error: "Only a signed-in operator can sync an account." });
  const read = readBrowserStats(req.body);
  if (!read) return res.status(400).json({ error: "LinkedIn did not show all numbers for one account. The earlier numbers are unchanged." });
  const result = saveBrowserStats(getDb(), req.query.id as string, read, { userId, extension: extensionVersion(req.body?.extension_version) });
  if (result === "missing") return res.status(404).json({ error: "Account not found." });
  if (result === "unbound") return res.status(409).json({ error: "Confirm which LinkedIn profile this account is first. Open Setup." });
  if (result === "other") return res.status(409).json({ error: `This browser is signed in to LinkedIn as linkedin.com/in/${read.profile}, which is not this account. Nothing was changed.` });
  return res.json({ ok: true });
}
