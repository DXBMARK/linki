import { randomUUID } from "node:crypto";
import type Database from "better-sqlite3";
import { partsOf, type LetterPart } from "./letter.ts";

export interface EmailMessage {
  uid: number;
  from: string;
  to: string;
  subject: string;
  date: string;
  text: string;
  html: string | null;
  messageId: string | null;
  /** The letters this one says it answers. */
  refs?: string[];
  part?: LetterPart;
}

/** A message that left. Mail servers do not put it in the inbox, so Linki keeps its own copy for the conversation. */
export function keepSent(db: Database.Database, mail: { targetId: string; emailAccountId: string; subject: string; body: string; messageId: string | null }): void {
  db.prepare("INSERT INTO sent_emails (id, target_id, email_account_id, subject, body, message_id, sent_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .run(randomUUID(), mail.targetId, mail.emailAccountId, mail.subject, mail.body, mail.messageId, new Date().toISOString());
}

/** The letters in the order they were written: what is in the mailbox, and what Linki sent and the mailbox does not hold.
 * Each says whether it belongs to the conversation Linki started or only to the history with this contact. */
export function withSent(db: Database.Database, targetId: string, emailAccountId: string, received: EmailMessage[]): EmailMessage[] {
  const known = new Set(received.map(m => m.messageId).filter(Boolean));
  const sent = (db.prepare(
    `SELECT s.subject, s.body, s.message_id, s.sent_at, a.from_email, t.email FROM sent_emails s
     JOIN email_accounts a ON a.id = s.email_account_id JOIN targets t ON t.id = s.target_id
     WHERE s.target_id = ? AND s.email_account_id = ? ORDER BY s.sent_at`
  ).all(targetId, emailAccountId) as Array<{ subject: string; body: string; message_id: string | null; sent_at: string; from_email: string; email: string | null }>)
    .map((s): EmailMessage => ({ uid: 0, from: s.from_email, to: s.email ?? "", subject: s.subject, date: s.sent_at, text: s.body, html: null, messageId: s.message_id }));
  const enrolled = db.prepare("SELECT MIN(created_at) at FROM run_profiles WHERE target_id = ?").get(targetId) as { at: string | null };
  const letters = [...received, ...sent.filter(s => !s.messageId || !known.has(s.messageId)).slice(-20)].sort((a, b) => a.date.localeCompare(b.date));
  const parts = partsOf(letters, sent, enrolled.at && new Date(enrolled.at.replace(" ", "T") + (enrolled.at.includes("Z") ? "" : "Z")).toISOString());
  return letters.map((letter, i) => ({ ...letter, part: letter.uid === 0 ? "conversation" : parts[i] }));
}
