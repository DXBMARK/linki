import { linkiSessionTokenOptions } from "@/lib/linki-auth-path";
import type { NextApiRequest, NextApiResponse } from "next";
import { getToken } from "next-auth/jwt";
import { getDb } from "@/lib/db";
import { deploymentProfile } from "@/lib/internal-eval-policy";
import { isStoredAccountEmail, parseAccountLoginAction } from "@/lib/linkedin/login-policy";
import { startHeadlessLogin, submitLoginChallenge, awaitLoginApproval } from "@/lib/linkedin/session";

import { createLoginJobs } from "@/lib/login-jobs";

const jobs = createLoginJobs();

export const config = { api: { bodyParser: { sizeLimit: "8kb" } } };

// This sensitive operation requires a normal-profile browser session, regardless
// of which validated request action is selected. Internal API keys do not authorize it.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader("Cache-Control", "private, no-store");
  if (req.method !== "POST" && req.method !== "GET") {
    res.setHeader("Allow", "GET, POST");
    return res.status(405).end();
  }
  if (deploymentProfile(process.env.LINKI_DEPLOYMENT_PROFILE) !== "normal") {
    return res.status(403).json({ error: "Account login is disabled for this deployment" });
  }
  const secret = process.env.NEXTAUTH_SECRET;
  if (!secret || secret.trim().length < 32 || req.headers.authorization) {
    return res.status(401).json({ error: "Browser session required" });
  }
  const token = await getToken({ req, secret, ...linkiSessionTokenOptions() }).catch(() => null);
  if (typeof token?.sub !== "string" || !token.sub) {
    return res.status(401).json({ error: "Browser session required" });
  }
  const db = getDb();
  const operator = db.prepare("SELECT id FROM users WHERE id = ?").get(token.sub);
  if (!operator) return res.status(401).json({ error: "Browser session required" });

  const id = req.query.id;
  if (typeof id !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(id)) {
    return res.status(400).json({ error: "Invalid account ID" });
  }
  const account = db.prepare("SELECT email FROM accounts WHERE id = ?").get(id) as
    | { email: string }
    | undefined;
  if (!account) return res.status(404).json({ error: "Account not found" });

  if (req.method === "GET") {
    if (typeof req.query.job !== "string") return res.status(400).json({ error: "Invalid job" });
    const job = jobs.get(token.sub, id, req.query.job);
    return job ? res.json(job) : res.status(404).json({ error: "Login job not found" });
  }
  if (typeof req.headers["content-type"] !== "string" ||
      req.headers["content-type"].split(";")[0].trim().toLowerCase() !== "application/json") {
    return res.status(415).json({ error: "JSON request required" });
  }
  const action = parseAccountLoginAction(req.body);
  if (!action) return res.status(400).json({ error: "Invalid login request" });
  if (action.step === "start" && !isStoredAccountEmail(action.email, account.email)) {
    return res.status(400).json({ error: "Use the email configured for this account" });
  }
  const job = jobs.start(token.sub, id, action.step, async () => {
    switch (action.step) {
      case "start": return startHeadlessLogin(id, account.email.trim(), action.password);
      case "verify": return submitLoginChallenge(id, action.code);
      case "await": return awaitLoginApproval(id);
    }
  });
  if (job.state === "busy") return res.status(409).json({ error: "Another login is running" });
  if (job.state === "no-challenge") return res.status(409).json({ error: "No login challenge in progress" });
  return res.status(202).json(job);
}
