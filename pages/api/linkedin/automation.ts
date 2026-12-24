import type { NextApiRequest, NextApiResponse } from "next";
import { linkedinBrowserAutomationAvailable, linkedinServerAvailable } from "@/lib/linkedin/access-policy";
import { providersAllowed, sendingAllowed } from "@/lib/limits";
import { pilotMode } from "@/lib/pilot";

export default function handler(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader("Cache-Control", "private, no-store");
  if (req.method !== "GET") { res.setHeader("Allow", "GET"); return res.status(405).end(); }
  return res.json({ enabled: linkedinBrowserAutomationAvailable(), server: linkedinServerAvailable() && !pilotMode(), pilot: pilotMode(), sending: sendingAllowed(), providers: providersAllowed() });
}
