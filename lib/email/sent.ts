import { randomUUID } from "node:crypto";
import type Database from "better-sqlite3";

export interface EmailMessage {
  uid: number;
  from: string;
  to: string;
  subject: string;
  date: string;
  text: string;
  html: string | null;
  messageId: string | null;
}

/** A message that left. Mail servers do not put it in the inbox, so Linki keeps its own copy for the conversation. */
export function keepSent(db: Database.Database, mail: { targetId: string; emailAccountId: string; subject: string; body: string; messageId: string | null }): void {
  db.prepare("INSERT INTO sent_emails (id, target_id, email_account_id, subject, body, message_id, sent_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .run(randomUUID(), mail.targetId, mail.emailAccountId, mail.subject, mail.body, mail.messageId, new Date().toISOString());
}

/** The conversation in the order it happened: what is in the mailbox, and what Linki sent and the mailbox does not hold. */
export function withSent(db: Database.Database, targetId: string, emailAccountId: string, received: EmailMessage[]): EmailMessage[] {
  const known = new Set(received.map(m => m.messageId).filter(Boolean));
  const sent = db.prepare(
    `SELECT s.subject, s.body, s.message_id, s.sent_at, a.from_email, t.email FROM sent_emails s
     JOIN email_accounts a ON a.id = s.email_account_id JOIN targets t ON t.id = s.target_id
     WHERE s.target_id = ? AND s.email_account_id = ? ORDER BY s.sent_at DESC LIMIT 20`
  ).all(targetId, emailAccountId) as Array<{ subject: string; body: string; message_id: string | null; sent_at: string; from_email: string; email: string | null }>;
  return [...received, ...sent.filter(s => !s.message_id || !known.has(s.message_id)).map(s => (
    { uid: 0, from: s.from_email, to: s.email ?? "", subject: s.subject, date: s.sent_at, text: s.body, html: null, messageId: s.message_id }))]
    .sort((a, b) => a.date.localeCompare(b.date));
}
