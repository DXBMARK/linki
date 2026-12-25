import type { NextApiRequest, NextApiResponse } from "next";
import { getDb } from "@/lib/db";
import { syncEmailInbox } from "@/lib/email/inbox";

/** POST: reads the mailboxes now, for replies to anything Linki has sent. The runner does the same once a day and before every follow-up. */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "POST") {
    res.setHeader("Allow", ["POST"]);
    return res.status(405).end();
  }
  const mailboxes = getDb().prepare(
    `SELECT a.id, a.name FROM email_accounts a WHERE trim(COALESCE(a.imap_host, '')) != ''
     AND EXISTS (SELECT 1 FROM run_profiles p WHERE p.email_account_id = a.id) ORDER BY a.name`
  ).all() as Array<{ id: string; name: string }>;
  let replies = 0, bounces = 0; const problems: Array<{ mailbox: string; message: string }> = [];
  for (const { id, name } of mailboxes) {
    const found = await syncEmailInbox(id);
    replies += found.replies; bounces += found.bounces;
    if (found.error) problems.push({ mailbox: name, message: found.error });
  }
  return res.json({ mailboxes: mailboxes.length, replies, bounces, problems });
}
