import type { ReactNode } from "react";
import { RiCheckLine, RiCloseLine, RiSubtractLine } from "react-icons/ri";
import type { MailboxTest, Side } from "@/lib/mailbox-test";

function Row({ label, side, server, off }: { label: string; side: Side | null; server: string; off: string }) {
  const [Icon, tone, text]: [typeof RiCheckLine, string, ReactNode] = side === null ? [RiSubtractLine, "text-base-content/70", off]
    : side.ok ? [RiCheckLine, "text-success", <>Connected <span className="text-base-content/70">to {server}</span></>]
      : [RiCloseLine, "text-error", <>Failed. <span className="text-base-content">{side.error}</span></>];
  return (
    <div className="flex gap-2 min-w-0">
      <dt className="w-28 shrink-0 text-base-content/70">{label}</dt>
      <dd className={`flex gap-1 min-w-0 font-medium ${tone}`}><Icon size={14} className="shrink-0 mt-px" aria-hidden="true" /><span className="min-w-0 break-words">{text}</span></dd>
    </div>
  );
}

/** Both halves of the last connection test, one under the other. They stay until the next test or a change of the settings. */
export default function MailboxTestResult({ name, test, problem, testing, smtp, imap }: {
  name: string; test: MailboxTest | null; problem?: string; testing: boolean; smtp: string; imap: string;
}) {
  return (
    <div role="status" aria-label={`Connection test for ${name}`} className={testing || problem || test ? "border-t border-base-300/40 px-4 py-2.5 text-xs" : ""}>
      {testing ? <p className="text-base-content/70">Signing in to the mail servers. No email is sent…</p>
        : problem ? <p className="text-error"><span className="font-medium">Not tested.</span> <span className="text-base-content">{problem}</span></p>
          : test && <>
            <dl className="flex flex-col gap-1">
              <Row label="Sending (SMTP)" side={test.smtp} server={smtp} off="" />
              <Row label="Receiving (IMAP)" side={test.imap} server={imap} off="Not set up. Replies are not collected." />
            </dl>
            <p className="mt-1.5 text-base-content/70">Tested {new Date(test.at).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}. The test signs in and sends no email.</p>
          </>}
    </div>
  );
}
