import type { NextApiRequest, NextApiResponse } from "next";
import { getDb } from "@/lib/db";
import { deploymentProfile } from "@/lib/internal-eval-policy";
import { encryptSecret, decryptSecret } from "@/lib/crypto";
import { ApolloError, checkApolloKey, rememberApolloCheck } from "@/lib/apollo";
import { providersAllowed, PROVIDERS_OFF } from "@/lib/limits";

const operatorProviders = new Set(["apollo", "openrouter", "claude"]);
/** `checked_at`: when the service last confirmed the key. `problem`: what it said against it since. */
export interface SavedKey { key: string; updated_at: string; configured: boolean; api_key_masked: string | null; checked_at: string | null; problem: string | null }

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const db = getDb(), internal = deploymentProfile(process.env.LINKI_DEPLOYMENT_PROFILE) === "internal-operator";

  if (req.method === "GET") {
    const rows = db.prepare("SELECT key, api_key, updated_at, checked_at, problem FROM integrations").all() as (Omit<SavedKey, "configured" | "api_key_masked"> & { api_key: string | null })[];
    return res.json(rows.map(({ api_key, ...row }): SavedKey => {
      if (internal) return { ...row, configured: !!api_key, api_key_masked: api_key ? "••••••••" : null };
      const plain = decryptSecret(api_key);
      return { ...row, configured: !!plain, api_key_masked: plain ? "••••••••" + plain.slice(-4) : null };
    }));
  }

  const key = req.method === "DELETE" ? req.query.key : req.body?.key;
  if (!["POST", "PATCH", "DELETE"].includes(req.method ?? "")) { res.setHeader("Allow", ["GET", "POST", "PATCH", "DELETE"]); return res.status(405).end(); }
  if (!key) return res.status(400).json({ error: "key required" });
  if (typeof key !== "string" || !operatorProviders.has(key)) return res.status(400).json({ error: "Unsupported integration" });

  if (req.method === "DELETE") {
    db.prepare("DELETE FROM integrations WHERE key = ?").run(key);
    return res.json({ ok: true });
  }

  /** Apollo itself says whether the key works. A key it refuses is not kept. */
  const ask = async (apiKey: string): Promise<{ status: number; error: string; problem: string } | null> => {
    try { await checkApolloKey(apiKey); return null; } catch (error) {
      if (!(error instanceof ApolloError)) throw error;
      return { status: error.problem === "key" || error.problem === "permission" ? 400 : 502, problem: error.problem, error: error.message };
    }
  };

  if (req.method === "PATCH") { // check the saved key again
    if (key !== "apollo") return res.status(400).json({ error: "This key cannot be checked." });
    if (!providersAllowed()) return res.status(403).json({ error: PROVIDERS_OFF });
    const plain = decryptSecret((db.prepare("SELECT api_key FROM integrations WHERE key = ?").get(key) as { api_key: string | null } | undefined)?.api_key ?? null);
    if (!plain) return res.status(404).json({ error: "No key is saved." });
    const refused = await ask(plain);
    if (!refused || refused.status === 400) rememberApolloCheck(db, refused?.problem ?? null);
    return refused ? res.status(refused.status).json({ error: refused.error }) : res.json({ ok: true });
  }

  const typed = typeof req.body.api_key === "string" ? req.body.api_key.trim() : "";
  if (!typed || typed.length > 8192 || /\s/.test(typed)) return res.status(400).json({ error: "Enter the key without spaces." });
  // Signed in to one of the private profiles, nothing leaves this server, so the key is kept unchecked as before.
  const check = key === "apollo" && !internal;
  if (check) {
    if (!providersAllowed()) return res.status(403).json({ error: PROVIDERS_OFF });
    const refused = await ask(typed);
    if (refused) return res.status(refused.status).json({ error: refused.problem === "key" ? "Apollo did not accept this key, so it was not saved. Copy it again from Apollo, without spaces." : `${refused.error} The key was not saved.` });
  }
  db.prepare(`
    INSERT INTO integrations (key, api_key, updated_at, checked_at, problem) VALUES (?, ?, datetime('now'), CASE WHEN ? THEN datetime('now') END, NULL)
    ON CONFLICT(key) DO UPDATE SET api_key = excluded.api_key, updated_at = excluded.updated_at, checked_at = excluded.checked_at, problem = NULL
  `).run(key, encryptSecret(typed), check ? 1 : 0);
  return res.json({ ok: true });
}
