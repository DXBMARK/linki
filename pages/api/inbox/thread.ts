import type { NextApiRequest, NextApiResponse } from "next";
import { getDb } from "@/lib/db";
import { decryptSecret } from "@/lib/crypto";
import { ownAddresses, readThread } from "@/lib/email/thread";
import { withSent, type EmailMessage } from "@/lib/email/sent";

export type { EmailMessage };

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "GET") {
    res.setHeader("Allow", ["GET"]);
    return res.status(405).end();
  }

  const { targetId, emailAccountId } = req.query as { targetId?: string; emailAccountId?: string };
  if (!targetId || !emailAccountId) return res.status(400).json({ error: "targetId and emailAccountId required" });

  const db = getDb();

  const target = db.prepare("SELECT email FROM targets WHERE id = ?").get(targetId) as { email: string | null } | undefined;
  if (!target?.email) return res.status(404).json({ error: "Target has no email" });

  const account = db.prepare(
    "SELECT imap_host, imap_port, username, password, imap_username, imap_password FROM email_accounts WHERE id = ?"
  ).get(emailAccountId) as {
    imap_host: string | null; imap_port: number | null;
    username: string; password: string;
    imap_username: string | null; imap_password: string | null;
  } | undefined;

  if (!account?.imap_host) return res.status(404).json({ error: "Email account not found or missing IMAP config" });

  const imapUser = account.imap_username ?? account.username;
  const imapPass = decryptSecret(account.imap_password) ?? decryptSecret(account.password)!;
  const targetEmail = target.email.toLowerCase();

  try {
    const messages = await readThread(
      { host: account.imap_host, port: account.imap_port ?? 993, user: imapUser, password: imapPass },
      targetEmail, ownAddresses(db)
    );
    return res.json({ messages: withSent(db, targetId, emailAccountId, messages) });
  } catch (err) {
    console.error("[inbox/thread] IMAP error:", err);
    return res.status(500).json({ error: "IMAP fetch failed" });
  }
}
