import { simpleParser, type AddressObject } from "mailparser";
import type Database from "better-sqlite3";
import { openMailbox, type MailboxSignIn } from "./imap.ts";
import type { EmailMessage } from "./sent.ts";

const LAST = 20;
const addresses = (field: AddressObject | AddressObject[] | undefined): string[] =>
  [field ?? []].flat().flatMap(a => a.value).flatMap(a => [a, ...(a.group ?? [])]).map(a => a.address?.toLowerCase() ?? "").filter(Boolean);

/** The addresses Linki's own mailboxes write from. */
export const ownAddresses = (db: Database.Database): string[] => [...new Set(
  (db.prepare("SELECT from_email, username, imap_username FROM email_accounts").all() as Array<Record<string, string | null>>)
    .flatMap(a => Object.values(a)).map(a => (a ?? "").toLowerCase().trim()).filter(a => a.includes("@")),
)];

/**
 * The letters between this contact and Linki's own mailboxes. A mailbox can also hold letters somebody else wrote to the
 * contact, such as forwarded notifications: those are nobody's conversation with the contact, and are never shown.
 * Which of the letters belong to a campaign is decided in letter.ts.
 */
export function readThread(mailbox: MailboxSignIn, contact: string, own: string[]): Promise<EmailMessage[]> {
  const them = contact.toLowerCase().trim();
  return new Promise((resolve, reject) => {
    const imap = openMailbox(mailbox);
    const end = () => { try { imap.end(); } catch { /* already closed */ } };
    const fail = (err: Error) => { end(); reject(err); };
    const search = (criteria: unknown[]) => new Promise<number[]>((found, failed) => imap.search(criteria, (err, uids) => err ? failed(err) : found(uids)));
    const read = (uids: number[]) => new Promise<EmailMessage[]>((found, failed) => {
      const letters: Array<Promise<EmailMessage | null>> = [];
      const fetch = imap.fetch(uids, { bodies: "", struct: false });
      fetch.on("message", msg => letters.push(new Promise(done => {
        const chunks: Buffer[] = []; let uid = 0;
        msg.on("attributes", attrs => { uid = attrs.uid; });
        msg.on("body", stream => { stream.on("data", (c: Buffer) => chunks.push(c)); });
        msg.once("end", async () => {
          try {
            const mail = await simpleParser(Buffer.concat(chunks)), from = addresses(mail.from), to = [...addresses(mail.to), ...addresses(mail.cc)];
            // The server's search also finds parts of an address, so the exact ones decide.
            if (!from.includes(them) && !(to.includes(them) && from.some(a => own.includes(a)))) return done(null);
            done({
              uid, from: mail.from?.text ?? "", to: [mail.to ?? []].flat().map(a => a.text).join(", "), subject: mail.subject ?? "(no subject)",
              date: mail.date?.toISOString() ?? new Date().toISOString(), text: mail.text ?? "", html: mail.html || null, messageId: mail.messageId ?? null,
              refs: [...new Set([mail.inReplyTo ?? [], mail.references ?? []].flat().flatMap(ids => ids.match(/<[^<>\s]+>/g) ?? []))],
            });
          } catch { done(null); /* a letter that cannot be read is left out */ }
        });
      })));
      fetch.once("error", failed);
      fetch.once("end", () => { void Promise.all(letters).then(all => found(all.filter(m => m !== null))); });
    });
    imap.once("error", fail);
    imap.once("ready", () => imap.openBox("INBOX", true, async err => {
      if (err) return fail(err);
      try {
        const uids = new Set(await search([["FROM", them]]));
        for (const mine of own) for (const uid of await search([["FROM", mine], ["TO", them]])) uids.add(uid);
        const letters = uids.size ? await read([...uids].sort((a, b) => a - b).slice(-LAST)) : [];
        end(); resolve(letters.sort((a, b) => a.date.localeCompare(b.date)));
      } catch (problem) { fail(problem as Error); }
    }));
    imap.connect();
  });
}
