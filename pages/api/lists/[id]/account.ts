import type { NextApiRequest, NextApiResponse } from "next";
import { getDb } from "@/lib/db";
import { operatorId } from "@/lib/operator";

/** A list imported before Linki kept its LinkedIn account. GET shows what is known; POST links it once a person has agreed.
 *  Nothing is linked by itself, and a list that has an account keeps it. */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "GET" && req.method !== "POST") { res.setHeader("Allow", ["GET", "POST"]); return res.status(405).end(); }
  res.setHeader("Cache-Control", "private, no-store");
  if (!await operatorId(req)) return res.status(403).json({ error: "Only a signed-in operator can link a list." });
  const db = getDb(), id = req.query.id as string;
  const list = db.prepare("SELECT account_id, sales_nav_url FROM lists WHERE id = ?").get(id) as { account_id: string | null; sales_nav_url: string | null } | undefined;
  if (!list) return res.status(404).json({ error: "List not found." });
  if (req.method === "GET") {
    if (list.account_id || !list.sales_nav_url) return res.json({ open: false, accounts: [] });
    // Earlier attempts to read this very link, by the account they were started for. A hint, not proof of who owns the list.
    const accounts = db.prepare(
      `SELECT a.id, a.name, a.li_profile profile, (SELECT count(*) FROM list_imports i WHERE i.list_id = ? AND i.account_id = a.id) attempts
       FROM accounts a WHERE a.li_profile IS NOT NULL ORDER BY attempts DESC, a.name`).all(id);
    return res.json({ open: true, accounts });
  }
  const { account_id: accountId, confirmed } = (req.body ?? {}) as Record<string, unknown>;
  if (confirmed !== true || typeof accountId !== "string") return res.status(400).json({ error: "Choose the account and confirm it." });
  if (!db.prepare("SELECT 1 FROM accounts WHERE id = ? AND li_profile IS NOT NULL").get(accountId)) return res.status(409).json({ error: "Confirm which LinkedIn profile this account is first. Open Setup." });
  const linked = db.prepare("UPDATE lists SET account_id = ? WHERE id = ? AND account_id IS NULL").run(accountId, id).changes;
  if (!linked && list.account_id !== accountId) return res.status(409).json({ error: "This list already belongs to another account. Nothing was changed." });
  return res.json({ ok: true });
}
