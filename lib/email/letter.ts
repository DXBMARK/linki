// What a letter says and where it belongs. Nothing here needs a mailbox or a database, so the page uses it as well.

export interface Letter { subject: string; date: string; messageId: string | null; refs?: string[] }
/** "conversation": what Linki sent and the answers to it. "history": every other letter between the two addresses. */
export type LetterPart = "conversation" | "history";

/** The subject without Re:, Fwd: and their relatives in other languages. */
export const subjectRoot = (subject: string) => subject.replace(/^\s*(?:(?:re|fw|fwd|aw|wg|sv|vs|tr|rv|ref|antw|odp|رد)\s*(?:\[\d+\])?\s*[:：]\s*)+/i, "").replace(/\s+/g, " ").trim().toLowerCase();

/**
 * Which letters belong to the conversation that Linki started. A mailbox can hold letters from the same person that are older
 * than the campaign or about something else: they are shown apart, never as part of it.
 * A letter belongs when it answers one that does (its headers name it), or when it came later under the same subject.
 */
export function partsOf(letters: Letter[], sent: { subject: string; date: string; messageId: string | null }[], enrolledAt: string | null): LetterPart[] {
  const order = letters.map((_, i) => i).sort((a, b) => letters[a].date.localeCompare(letters[b].date));
  const known = new Set(sent.map(s => s.messageId).filter(id => id !== null)), parts: LetterPart[] = letters.map(() => "history");
  const first = [...sent.map(s => s.date), ...(enrolledAt ? [enrolledAt] : [])].sort()[0], subjects = new Set(sent.map(s => subjectRoot(s.subject)).filter(Boolean));
  for (const i of order) {
    const letter = letters[i], own = letter.messageId !== null && known.has(letter.messageId), answers = (letter.refs ?? []).some(id => known.has(id));
    // Campaigns from before Linki kept its own copies left no letter to compare with, so there the date decides.
    const later = first !== undefined && letter.date >= first && (!sent.length || subjects.has(subjectRoot(letter.subject)));
    if (!own && !answers && !later) continue;
    parts[i] = "conversation"; if (letter.messageId) known.add(letter.messageId);
  }
  return parts;
}

const QUOTE = [
  /^[ \t]*(?:On|Am|Le|El|Il|Op|Em|في)(?=\s)(?=[^\n]*\d{1,2}[^\n]*\d{2})[^\n]{5,200}(?:\n[^\n]{0,200})?(?:wrote|a écrit|escribió|ha scritto|escreveu|(?:schrieb|schreef|كتب)[^\n]{0,80})[ \t]*:[ \t]*$/m,
  /^[ \t]*-{2,}[ \t]*(?:Original Message|Ursprüngliche Nachricht|Message d'origine)[ \t]*-{2,}[ \t]*$/im,
  /^[ \t]*_{10,}[ \t]*\n[ \t]*From:[^\n]+$/m,
  /^[ \t]*From:[^\n]+\n(?:[ \t]*\n)?[ \t]*(?:Sent|Date):[^\n]+$/m,
  /(?:^[ \t]*>[^\n]*(?:\n|$)){2,}\s*$/m,
];
/** The new words of a letter and, after them, the older letters it repeats. A forwarded letter is itself the message, so it stays whole. */
export function splitQuoted(text: string): { own: string; quoted: string } {
  const body = text.replace(/\r\n/g, "\n"), whole = { own: body.trim(), quoted: "" };
  if (/^[ \t]*-{2,}[ \t]*Forwarded message[ \t]*-{2,}|^[ \t]*Begin forwarded message:/im.test(body)) return whole;
  const at = Math.min(...QUOTE.map(mark => mark.exec(body)?.index ?? Infinity));
  if (at === Infinity || !body.slice(0, at).trim()) return whole;
  // An answer written between the quoted lines must not disappear with them.
  const rest = body.slice(at), lines = rest.split("\n"), quotes = lines.filter(line => /^[ \t]*>/.test(line)).length;
  if (quotes && lines.slice(lines.findIndex(line => /^[ \t]*>/.test(line))).some(line => line.trim() && !/^[ \t]*>/.test(line))) return whole;
  return { own: body.slice(0, at).trim(), quoted: rest.trim() };
}
