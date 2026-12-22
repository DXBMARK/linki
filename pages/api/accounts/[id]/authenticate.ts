import type { NextApiRequest, NextApiResponse } from "next";
import { getDb } from "@/lib/db";
import { encryptSecret } from "@/lib/crypto";
import { accountOperatorRequest } from "@/lib/linkedin/operator-request";
import { sessionStateFromInput } from "@/lib/linkedin/session-cookies";
import { closeSession } from "@/lib/linkedin/session";

export const config = { api: { bodyParser: { sizeLimit: "32kb" } } };

// Stores a session the operator copied from their own signed-in browser, encrypted at rest.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader("Cache-Control", "private, no-store");
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).end();
  }
  const operator = await accountOperatorRequest(req, res);
  if (!operator) return;
  const state = sessionStateFromInput(req.body);
  if (!state) return res.status(400).json({ error: "Invalid LinkedIn session value" });
  getDb().prepare("UPDATE accounts SET cookies_json = ?, is_authenticated = 1 WHERE id = ?")
    .run(encryptSecret(JSON.stringify(state)), operator.accountId);
  await closeSession(operator.accountId);
  return res.json({ ok: true });
}
