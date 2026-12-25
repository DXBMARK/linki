import type { ReactNode } from "react";

/** The words of a button, with a spinner over them while it works. The size stays the same, so the button beside it, often
 *  Cancel, does not slide under the pointer. */
export default function Busy({ when, children }: { when: boolean; children: ReactNode }) {
  return (
    <span className="relative inline-flex items-center gap-1.5">
      <span className={`inline-flex items-center gap-1.5 ${when ? "opacity-0" : ""}`}>{children}</span>
      {when && <span aria-hidden className="loading loading-spinner loading-xs absolute inset-0 m-auto" />}
    </span>
  );
}
