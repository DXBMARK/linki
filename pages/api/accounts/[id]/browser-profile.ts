import type { NextApiRequest, NextApiResponse } from "next";
import { getDb } from "@/lib/db";
import { profileName } from "@/lib/linkedin/browser-leads";
import { bindProfile } from "@/lib/linkedin/browser-stats";
import { operatorId } from "@/lib/operator";

/** Links a Linki account to the LinkedIn profile the operator confirmed on the Setup page. */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "POST") {
    res.setHeader("Allow", ["POST"]);
    return res.status(405).end();
  }
  if (!await operatorId(req)) return res.status(403).json({ error: "Only a signed-in operator can link an account." });
  const profile = profileName(req.body?.profile);
  if (!profile || req.body?.confirmed !== true) return res.status(400).json({ error: "Confirm the LinkedIn profile first." });
  const result = bindProfile(getDb(), req.query.id as string, profile);
  if (result === "missing") return res.status(404).json({ error: "Account not found." });
  if (result === "taken") return res.status(409).json({ error: "Another account in Linki already uses this LinkedIn profile." });
  if (result === "other") return res.status(409).json({ error: "This account is linked to a different LinkedIn profile. Sign in to that profile, or add a second account in Settings." });
  return res.json({ profile });
}
