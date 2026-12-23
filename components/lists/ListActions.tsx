import Link from "next/link";
import { RiDownloadLine, RiMailCheckLine } from "react-icons/ri";

/** The two things people come to a list for, one click away from wherever the list is shown. */
export default function ListActions({ id, name, leads }: { id: string; name: string; leads: number }) {
  return (
    <div className="flex flex-col sm:flex-row items-end sm:items-center gap-2 justify-end whitespace-nowrap">
      <Link prefetch={false} href={`/lists/${id}?do=import`} aria-label={`Import into ${name}`} className="btn btn-outline btn-xs"><RiDownloadLine size={13} /> Import</Link>
      {leads > 0 && <Link prefetch={false} href={`/lists/${id}?do=emails`} aria-label={`Find emails for ${name}`} className="btn btn-outline btn-xs"><RiMailCheckLine size={13} /> Find emails</Link>}
    </div>
  );
}
