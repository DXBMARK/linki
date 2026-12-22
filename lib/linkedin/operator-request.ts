import type { NextApiRequest, NextApiResponse } from "next";
import { getToken } from "next-auth/jwt";
import { getDb } from "@/lib/db";
import { linkiSessionTokenOptions } from "@/lib/linki-auth-path";
import { deploymentProfile } from "@/lib/internal-eval-policy";
import { linkedinBrowserAutomationAvailable, LINKEDIN_DATA_ACCESS_REQUIRED } from "@/lib/linkedin/access-policy";

/**
 * Gate for routes that accept LinkedIn credentials or sessions: normal profile, automation
 * on, a signed-in operator's browser session (never an API key), and an existing account.
 */
export async function accountOperatorRequest(req: NextApiRequest, res: NextApiResponse):
  Promise<{ owner: string; accountId: string; email: string } | null> {
  const deny = (status: number, error: string) => { res.status(status).json({ error }); return null; };
  if (deploymentProfile(process.env.LINKI_DEPLOYMENT_PROFILE) !== "normal") return deny(403, "Account login is disabled for this deployment");
  if (!linkedinBrowserAutomationAvailable()) return deny(403, LINKEDIN_DATA_ACCESS_REQUIRED);
  const secret = process.env.NEXTAUTH_SECRET;
  if (!secret || secret.trim().length < 32 || req.headers.authorization) return deny(401, "Browser session required");
  const token = await getToken({ req, secret, ...linkiSessionTokenOptions() }).catch(() => null);
  if (typeof token?.sub !== "string" || !token.sub) return deny(401, "Browser session required");
  const db = getDb();
  if (!db.prepare("SELECT id FROM users WHERE id = ?").get(token.sub)) return deny(401, "Browser session required");
  const id = req.query.id;
  if (typeof id !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(id)) return deny(400, "Invalid account ID");
  const account = db.prepare("SELECT email FROM accounts WHERE id = ?").get(id) as { email: string } | undefined;
  if (!account) return deny(404, "Account not found");
  if (req.method === "POST" && req.headers["content-type"]?.split(";")[0].trim().toLowerCase() !== "application/json") {
    return deny(415, "JSON request required");
  }
  return { owner: token.sub, accountId: id, email: account.email };
}
