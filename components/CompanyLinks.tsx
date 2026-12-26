import { useCallback, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { RiLinksLine } from "react-icons/ri";
import Busy from "@/components/ui/Busy";
import { linkiFetch } from "@/lib/app-path";
import type { LinkBatch, LinkPlan, PlannedCompany } from "@/lib/company-link";

const people = (n: number) => `${n.toLocaleString("en-GB")} ${n === 1 ? "contact" : "contacts"}`;
const when = (utc: string) => new Date(utc.replace(" ", "T") + "Z").toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/** Shows which contacts can be connected to which company, and does it only when the person says so. */
export default function CompanyLinks({ onChanged }: { onChanged: () => void }) {
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<{ plan: LinkPlan; batches: LinkBatch[] } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const res = await linkiFetch("/api/companies/links", { cache: "no-store" });
    if (!res.ok) { toast.error("The preview could not be loaded"); return; }
    setData(await res.json());
  }, []);

  async function send(body: { action: "apply" } | { action: "undo"; batch_id: string }) {
    setBusy(true);
    try {
      const res = await linkiFetch("/api/companies/links", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const answer = await res.json().catch(() => ({}));
      if (!res.ok) { toast.error(answer.error ?? "That did not work"); return; }
      toast.success(body.action === "apply" ? `Linked ${people(answer.batch.linked)}` : `Unlinked ${people(answer.unlinked)}`);
      await load();
      onChanged();
    } finally { setBusy(false); }
  }

  const plan = data?.plan;
  const group = (title: string, list: PlannedCompany[], note: string) => list.length > 0 && (
    <details className="border border-base-300/50 rounded-lg mb-2">
      <summary className="cursor-pointer px-3 py-2 text-sm">{title} <span className="text-base-content/70 tabular-nums">({list.length})</span></summary>
      <div className="px-3 pb-2">
        <p className="text-xs text-base-content/70 mb-2">{note}</p>
        <ul className="max-h-60 overflow-y-auto space-y-1.5">
          {list.map(c => (
            <li key={c.key} className="text-sm">
              <span className="font-medium">{c.name}</span>{c.domain && <span className="text-xs text-base-content/70"> {c.domain}</span>}
              <span className="block text-xs text-base-content/70">
                {c.contacts.map((p, i) => <span key={p.id}>{i > 0 && ", "}<Link className="link link-hover" href={`/contacts/${p.id}`}>{p.name || "Unnamed"}</Link></span>)}
                {c.reason && `. ${c.reason}`}
              </span>
            </li>
          ))}
        </ul>
      </div>
    </details>
  );

  return (
    <>
      <button type="button" data-tour="companies-link" className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium border border-base-300 hover:bg-base-300/50 transition-colors"
        onClick={() => { setOpen(true); setData(null); void load(); }}>
        <RiLinksLine size={15} /> Link contacts
      </button>
      {open && (
        <div className="modal modal-open" role="dialog" aria-modal="true" aria-label="Link contacts to companies">
          <div className="modal-box bg-base-200 border border-base-300/50 max-w-xl text-left">
            <h3 className="font-semibold text-base mb-1">Link contacts to companies</h3>
            <p className="text-sm text-base-content/70 mb-4">This is a preview. Nothing changes until you press the button below.</p>
            {!plan ? <p className="text-sm"><span className="loading loading-spinner loading-xs" /> Reading…</p> : (
              <>
                <p role="status" className="text-sm mb-3">
                  <strong>{people(plan.link)}</strong> can be linked, {plan.create} new {plan.create === 1 ? "company" : "companies"} will be added.
                  {" "}{people(plan.review)} need your decision and {people(plan.no_company)} have no company name. {plan.already.toLocaleString("en-GB")} already linked.
                </p>
                {group("New companies", plan.companies.filter(c => c.action === "create"), "Each name is used in one spelling only, so it is added as one company.")}
                {group("Into companies you already have", plan.companies.filter(c => c.action === "link"), "Nothing you entered on these companies is changed.")}
                {group("Left for you", plan.companies.filter(c => c.action === "review"), "Linki does not guess these. Open a contact to choose the company.")}
                {data.batches.some(b => !b.undone_at) && (
                  <ul className="mt-3 space-y-1">
                    {data.batches.filter(b => !b.undone_at).map(b => (
                      <li key={b.id} className="flex items-center gap-2 text-sm">
                        <span className="flex-1">{when(b.made_at)}: {people(b.linked)} linked, {b.created} added</span>
                        <button type="button" className="link link-primary" disabled={busy} onClick={() => send({ action: "undo", batch_id: b.id })}>Undo</button>
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
            <div className="modal-action mt-4">
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setOpen(false)}>Close</button>
              <button type="button" className="btn btn-primary btn-sm" disabled={busy || !plan?.link} onClick={() => send({ action: "apply" })}>
                <Busy when={busy}>{plan?.link ? `Link ${people(plan.link)}` : "Nothing to link"}</Busy>
              </button>
            </div>
          </div>
          <div className="modal-backdrop" onClick={() => setOpen(false)} />
        </div>
      )}
    </>
  );
}
