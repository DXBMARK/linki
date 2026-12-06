import type { NextApiRequest, NextApiResponse } from "next";
import { getDb } from "@/lib/db";
import { deploymentProfile } from "@/lib/internal-eval-policy";
import { encryptSecret, decryptSecret } from "@/lib/crypto";

const operatorProviders = new Set(["apollo", "openrouter", "claude"]);

export default function handler(req: NextApiRequest, res: NextApiResponse) {
  const db = getDb();

  if (req.method === "GET") {
    if (deploymentProfile(process.env.LINKI_DEPLOYMENT_PROFILE) === "internal-operator") {
      const rows = db.prepare("SELECT key, updated_at, CASE WHEN length(api_key) > 0 THEN 1 ELSE 0 END AS configured FROM integrations").all() as {key:string; updated_at:string; configured:number}[];
      return res.json(rows.map(({key,updated_at,configured}) => ({key, updated_at, configured: !!configured, api_key_masked: configured ? "••••••••" : null})));
    }
    const rows = db.prepare("SELECT key, api_key, updated_at FROM integrations").all() as {
      key: string;
      api_key: string | null;
      updated_at: string;
    }[];
    const masked = rows.map((r) => {
      const plain = decryptSecret(r.api_key);
      return {
        key: r.key,
        updated_at: r.updated_at,
        api_key_masked: plain ? "••••••••" + plain.slice(-4) : null,
        configured: !!plain,
      };
    });
    return res.json(masked);
  }

  if (req.method === "POST") {
    const { key, api_key } = req.body;
    if (!key) return res.status(400).json({ error: "key required" });
    if (deploymentProfile(process.env.LINKI_DEPLOYMENT_PROFILE) === "internal-operator" && (typeof key !== "string" || !operatorProviders.has(key))) return res.status(400).json({error:"Unsupported integration"});
    if (typeof api_key !== "string" || !api_key.trim() || api_key.length > 8192) return res.status(400).json({ error: "A valid API key is required" });
    db.prepare(`
      INSERT INTO integrations (key, api_key, updated_at)
      VALUES (?, ?, datetime('now'))
      ON CONFLICT(key) DO UPDATE SET api_key = excluded.api_key, updated_at = excluded.updated_at
    `).run(key, encryptSecret(api_key));
    return res.json({ ok: true });
  }

  if (req.method === "DELETE") {
    const { key } = req.query;
    if (!key) return res.status(400).json({ error: "key required" });
    if (deploymentProfile(process.env.LINKI_DEPLOYMENT_PROFILE) === "internal-operator" && (typeof key !== "string" || !operatorProviders.has(key))) return res.status(400).json({error:"Unsupported integration"});
    db.prepare("DELETE FROM integrations WHERE key = ?").run(key);
    return res.json({ ok: true });
  }

  res.setHeader("Allow", ["GET", "POST", "DELETE"]);
  res.status(405).end();
}
