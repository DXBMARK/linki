import type { EmailMessage } from "@/lib/email/sent";
import { splitQuoted } from "@/lib/email/letter";

const date = (iso: string) => new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

/** One letter as text. A link or an address without a space in it breaks inside the letter instead of running past its edge. */
export default function EmailLetter({ letter, theirs, showSubject }: { letter: EmailMessage; theirs: boolean; showSubject?: boolean }) {
  const { own, quoted } = splitQuoted(letter.text);
  return (
    <article className={`rounded-lg p-3.5 min-w-0 border ${theirs ? "bg-base-200 border-base-300/40" : "bg-primary/8 border-primary/20"}`}>
      <header className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 mb-2 text-xs text-base-content/70">
        <span className="font-medium min-w-0 wrap-anywhere">{letter.from}</span>
        <time dateTime={letter.date}>{date(letter.date)}</time>
      </header>
      {showSubject && <p className="text-sm font-medium text-base-content mb-1 wrap-anywhere">{letter.subject}</p>}
      <p className="text-sm text-base-content whitespace-pre-wrap leading-relaxed wrap-anywhere">{own || "(no text content)"}</p>
      {quoted && (
        <details className="mt-2 text-sm text-base-content/70">
          <summary className="cursor-pointer w-fit py-1">Show quoted text</summary>
          <p className="mt-1 pl-3 border-l-2 border-base-300 whitespace-pre-wrap leading-relaxed wrap-anywhere">{quoted}</p>
        </details>
      )}
    </article>
  );
}
