/** What the last connection test found. A side is good only when the server said so in as many words. */
export type Side = { ok: true } | { ok: false; error: string };
export interface MailboxTest { at: string; smtp: Side; /** null: receiving is not set up for this mailbox */ imap: Side | null }

const NO_RESULT = "The test gave no result. Try again.";
const side = (value: unknown): Side | undefined => {
  const { ok, error } = (value ?? {}) as { ok?: unknown; error?: unknown };
  if (ok === true) return { ok };
  return ok === false ? { ok, error: typeof error === "string" && error ? error : "The mail server refused the connection." } : undefined;
};

/** Reads the answer to a connection test. Anything but a complete answer is a `problem`, never a pass. */
export async function readMailboxTest(res: Response): Promise<Pick<MailboxTest, "smtp" | "imap"> | { problem: string }> {
  const body = await res.json().catch(() => null) as { smtp?: unknown; imap?: unknown; error?: unknown } | null;
  const smtp = side(body?.smtp), imap = body?.imap === null ? null : side(body?.imap) ?? { ok: false as const, error: NO_RESULT };
  const passed = smtp?.ok && imap?.ok !== false;
  if (!smtp || (passed && !res.ok)) return { problem: typeof body?.error === "string" && body.error ? body.error : NO_RESULT };
  return { smtp, imap };
}

/** The stored form of the last test. A value that cannot be read counts as "not tested". */
export function storedMailboxTest(json: string | null | undefined): MailboxTest | null {
  try {
    const value = JSON.parse(json ?? "null"), smtp = side(value?.smtp), imap = value?.imap === null ? null : side(value?.imap);
    return smtp && imap !== undefined && typeof value.at === "string" ? { at: value.at, smtp, imap } : null;
  } catch { return null; }
}
