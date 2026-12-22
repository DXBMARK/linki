import type { NextApiRequest, NextApiResponse } from "next";
import { getDb } from "@/lib/db";
import { readBrowserStats, saveBrowserStats } from "@/lib/linkedin/browser-stats";

/** Account counters read by the Linki browser extension in the operator's own LinkedIn tab. */
export default function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "POST") {
    res.setHeader("Allow", ["POST"]);
    return res.status(405).end();
  }
  const read = readBrowserStats(req.body);
  if (!read) return res.status(400).json({ error: "The statistics sent by the browser were not in the expected form. Nothing was changed." });
  const result = saveBrowserStats(getDb(), req.query.id as string, read);
  if (result === "missing") return res.status(404).json({ error: "Account not found" });
  if (result === "other") {
    return res.status(409).json({ error: `This browser is signed in to LinkedIn as linkedin.com/in/${read.profile}, which is not this account. Nothing was changed.` });
  }
  return res.json({ status: result });
}
