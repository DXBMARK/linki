import type { NextApiRequest, NextApiResponse } from "next";
import { getDb } from "@/lib/db";
import { testSmtpConnection, testImapConnection } from "@/lib/email/sender";
import { decryptSecret } from "@/lib/crypto";
import type { MailboxTest, Side } from "@/lib/mailbox-test";

const side = (error: string | null): Side => error ? { ok: false, error } : { ok: true };

interface AccountRow {
  from_email: string;
  from_name: string | null;
  smtp_host: string;
  smtp_port: number;
  smtp_secure: number;
  imap_host: string | null;
  imap_port: number;
  username: string;
  password: string;
  imap_username: string | null;
  imap_password: string | null;
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "POST") {
    res.setHeader("Allow", ["POST"]);
    return res.status(405).end();
  }

  const db = getDb();
  const id = req.query.id as string;

  const row = db
    .prepare("SELECT * FROM email_accounts WHERE id = ?")
    .get(id) as AccountRow | undefined;

  if (!row) return res.status(404).json({ error: "This mailbox no longer exists." });

  let account: AccountRow | null = null;
  try { account = { ...row, password: decryptSecret(row.password)!, imap_password: decryptSecret(row.imap_password) }; }
  catch { /* saved under another key */ }
  const locked = "The saved password could not be read. Open Edit, enter it again and save.";

  // The two sides do not depend on each other, so a silent sending server does not hold up the other answer.
  const [smtpError, imapError] = !account ? [locked, locked] : await Promise.all([testSmtpConnection(account),
    account.imap_host ? testImapConnection({
      imap_host: account.imap_host,
      imap_port: account.imap_port ?? 993,
      username: account.username,
      password: account.password,
      imap_username: account.imap_username,
      imap_password: account.imap_password,
    }) : null]);

  const result: MailboxTest = { at: new Date().toISOString(), smtp: side(smtpError), imap: row.imap_host ? side(imapError) : null };
  const ok = result.smtp.ok && result.imap?.ok !== false;

  // The mark on the page is the result of the last test, so a mailbox that stopped working loses it.
  db.prepare("UPDATE email_accounts SET is_verified = ?, connection_test = ? WHERE id = ?").run(ok ? 1 : 0, JSON.stringify(result), id);

  // An inbox that could not be read before is read again soon, not only after the usual wait.
  if (result.imap?.ok) db.prepare("UPDATE email_accounts SET inbox_synced_at = NULL WHERE id = ? AND inbox_error IS NOT NULL").run(id);

  return res.status(ok ? 200 : 400).json({ ok, ...result });
}
