import { linkiSessionTokenOptions } from "@/lib/linki-auth-path";
import type { NextApiRequest, NextApiResponse } from "next";
import { getToken } from "next-auth/jwt";
import { getDb } from "@/lib/db";
import { deploymentProfile } from "@/lib/internal-eval-policy";
import { isStoredAccountEmail, parseAccountLoginAction } from "@/lib/linkedin/login-policy";
import { startHeadlessLogin, submitLoginChallenge, awaitLoginApproval } from "@/lib/linkedin/session";

export const config = { api: { bodyParser: { sizeLimit: "8kb" } } };

// This sensitive operation requires a normal-profile browser session, regardless
// of which validated request action is selected. Internal API keys do not authorize it.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader("Cache-Control", "private, no-store");
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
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

  if (typeof req.headers["content-type"] !== "string" ||
      req.headers["content-type"].split(";")[0].trim().toLowerCase() !== "application/json") {
    return res.status(415).json({ error: "JSON request required" });
  }
  const id = req.query.id;
  if (typeof id !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(id)) {
    return res.status(400).json({ error: "Invalid account ID" });
  }
  const action = parseAccountLoginAction(req.body);
  if (!action) return res.status(400).json({ error: "Invalid login request" });
  const account = db.prepare("SELECT email FROM accounts WHERE id = ?").get(id) as
    | { email: string }
    | undefined;
  if (!account) return res.status(404).json({ error: "Account not found" });

  try {
    switch (action.step) {
      case "start":
        if (!isStoredAccountEmail(action.email, account.email)) {
          return res.status(400).json({ error: "Use the email configured for this account" });
        }
        return res.json(await startHeadlessLogin(id, account.email.trim(), action.password));
      case "verify":
        return res.json(await submitLoginChallenge(id, action.code));
      case "await":
        return res.json(await awaitLoginApproval(id));
    }
  } catch {
    return res.status(500).json({ error: "Authentication did not complete" });
  }
}
