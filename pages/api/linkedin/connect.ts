import type { NextApiRequest, NextApiResponse } from "next";
import { getToken } from "next-auth/jwt";
import { getDb } from "@/lib/db";
import { linkiAuthOrigin, linkiSessionTokenOptions } from "@/lib/linki-auth-path";
import { linkiPath } from "@/lib/app-path";
import { deploymentProfile } from "@/lib/internal-eval-policy";
import { createOidcAttempt, consumeOidcAttempt, ensureOidcSchema, exchangeLinkedInCode, recordOidcReceipt, listOidcReceipts, oidcFailureReason, newOidcBrowserBinding } from "@/lib/linkedin/oidc";

export const config = { api: { bodyParser: { sizeLimit: "2kb" } } };

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("Referrer-Policy", "no-referrer");
  if (req.method !== "GET" && req.method !== "POST") {
    res.setHeader("Allow", "GET, POST"); return res.status(405).end();
  }
  if (deploymentProfile(process.env.LINKI_DEPLOYMENT_PROFILE) !== "normal") return res.status(403).json({ error: "LinkedIn sign-in disabled" });
  const secret = process.env.NEXTAUTH_SECRET;
  if (!secret || secret.trim().length < 32 || req.headers.authorization) return res.status(401).json({ error: "Browser session required" });
  const token = await getToken({ req, secret, ...linkiSessionTokenOptions() }).catch(() => null);
  if (typeof token?.sub !== "string" || !token.sub) return res.status(401).json({ error: "Browser session required" });
  const owner = token.sub;
  const db = getDb();
  if (!db.prepare("SELECT id FROM users WHERE id=?").get(owner)) return res.status(401).json({ error: "Browser session required" });

  const origin = linkiAuthOrigin();
  const clientId = process.env.LINKI_LINKEDIN_CLIENT_ID?.trim();
  const clientSecret = process.env.LINKI_LINKEDIN_CLIENT_SECRET;
  const redirectUri = origin ? origin + linkiPath("/api/linkedin/connect") : "";
  const configured = !!(origin?.startsWith("https:") && clientId && clientSecret && redirectUri === process.env.LINKI_LINKEDIN_REDIRECT_URI);
  const cookieName = "__Secure-linki-oidc-attempt";
  const cookiePath = linkiPath("/api/linkedin/connect");
  const setBinding = (value: string, maxAge: number) => res.setHeader("Set-Cookie",
    `${cookieName}=${value}; Path=${cookiePath}; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax`);
  const callback = (result: "verified" | "denied" | "failed", reason?: string) =>
    res.redirect(303, linkiPath(`/settings?tab=linkedin&linkedin=${result}${reason ? "&reason=" + encodeURIComponent(reason) : ""}`));

  if (!configured || !clientId || !clientSecret) {
    if (req.method === "GET" && !Object.keys(req.query).length) return res.json({ configured: false, receipts: [] });
    return res.status(503).json({ error: "Official LinkedIn application is not configured" });
  }
  const provider = { clientId, clientSecret, redirectUri };
  const rejected = (reason: "missing_state" | "invalid_attempt" | "missing_code" | "receipt_conflict") => {
    console.warn("[linki-oidc] rejected", reason);
    return callback("failed", reason);
  };
  let stage: "database" | "exchange" | "receipt" = "database";
  try {
    ensureOidcSchema(db);
    if (req.method === "POST") {
      if (req.headers.origin !== origin || req.headers["content-type"]?.split(";")[0].trim() !== "application/json")
        return res.status(403).json({ error: "Same-origin JSON required" });
      const id = req.body?.accountId;
      if (typeof id !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(id)) return res.status(400).json({ error: "Invalid account" });
      const account = db.prepare("SELECT email FROM accounts WHERE id=?").get(id) as { email: string } | undefined;
      if (!account) return res.status(404).json({ error: "Account not found" });
      const binding = newOidcBrowserBinding();
      const attempt = createOidcAttempt(db, owner, id, account.email, provider, binding);
      setBinding(binding, 600);
      return res.json(attempt);
    }
    if (!Object.keys(req.query).length) return res.json({ configured: true, receipts: listOidcReceipts(db, owner, provider) });
    const { state, code, error } = req.query;
    if (typeof state !== "string") return rejected("missing_state");
    const attempt = consumeOidcAttempt(db, owner, state, req.cookies?.[cookieName] ?? "");
    if (!attempt || attempt.client_id !== clientId || attempt.redirect_uri !== redirectUri) return rejected("invalid_attempt");
    setBinding("", 0);
    if (error !== undefined) return callback("denied");
    if (typeof code !== "string") return rejected("missing_code");
    stage = "exchange";
    const receipt = await exchangeLinkedInCode(provider, code, attempt);
    stage = "receipt";
    if (!recordOidcReceipt(db, owner, attempt.account_id, provider, receipt)) return rejected("receipt_conflict");
    return callback("verified");
  } catch (error) {
    // Only fixed reason codes; never log codes, tokens, provider error text or member data.
    const reason = stage === "exchange" ? oidcFailureReason(error) : stage + "_error";
    console.warn("[linki-oidc] rejected", reason);
    if (req.method === "GET" && Object.keys(req.query).length) return callback("failed", reason);
    return res.status(503).json({ error: "LinkedIn authorization unavailable" });
  }
}
