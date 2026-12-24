import { useCallback, useEffect, useRef, useState } from "react";
import { linkiFetch, linkiPath } from "@/lib/app-path";
import type { Outcome } from "@/lib/openenrich/evidence";
import type { EnrichmentItem, EnrichmentJob, Preview, Problem } from "@/lib/openenrich/jobs";
import { ATTRIBUTION_LABEL, DELIVERABILITY_LABEL, DISCOVERY_LABEL, OUTCOME_LABEL, tally } from "@/lib/openenrich/labels";

const TONE: Record<Outcome, string> = {
  verified: "bg-success/15 text-success", candidate: "bg-warning/15 text-warning", catch_all: "bg-warning/15 text-warning",
  unknown: "bg-info/15 text-info", not_found: "bg-base-300 text-base-content", needs_review: "bg-info/15 text-info",
  failed: "bg-error/15 text-error", excluded: "bg-base-300 text-base-content",
};
const PROBLEM: Record<Problem, string> = {
  verified: "Already has a confirmed address. It stays as it is.",
  not_approved: "Not one of the contacts approved for this pilot.",
  no_name: "Needs a first and a last name. Edit the contact first.",
  no_company: "No company is saved. Enter the company's website, or add the company to the contact.",
  bad_website: "This is not a company website address.",
};

/** `suggest` asks who to look up when nobody was picked. `loaded` turns true once the server has answered. */
export interface Enrichment { loaded: boolean; available: boolean; job: EnrichmentJob | null; suggest: () => Promise<string[]>; begin: (job: EnrichmentJob) => void; again: () => Promise<void> }

/** Keeps the latest address lookup of a list, also after a reload. `onDone` runs once results are in. */
export function useEnrichment(listId: string, onDone: () => Promise<unknown>): Enrichment {
  const [state, setState] = useState<{ loaded: boolean; available: boolean; job: EnrichmentJob | null }>({ loaded: false, available: false, job: null });
  const done = useRef(onDone);
  useEffect(() => { done.current = onDone; }, [onDone]);
  useEffect(() => {
    let here = true;
    linkiFetch(`/api/lists/${listId}/enrichment`, { cache: "no-store" }).then(res => res.ok ? res.json() : null).then(data => { if (here && data) setState({ available: data.available, job: data.job, loaded: true }); }).catch(() => {});
    return () => { here = false; };
  }, [listId]);
  const id = state.job?.id, open = state.job?.status === "queued" || state.job?.status === "running";
  useEffect(() => {
    if (!open || !id) return;
    const timer = setInterval(async () => {
      const res = await linkiFetch(`/api/enrichment/${id}`, { cache: "no-store" }).catch(() => null);
      if (!res?.ok) return;
      const { job } = await res.json() as { job: EnrichmentJob };
      setState(s => ({ ...s, job }));
      if (job.status === "done") await done.current();
    }, 2_000);
    return () => clearInterval(timer);
  }, [id, open]);
  const begin = useCallback((job: EnrichmentJob) => setState(s => ({ ...s, job })), []);
  // Asked at the moment it is needed: an import, a new contact or a finished lookup changes the answer.
  const suggest = useCallback(async () => {
    const res = await linkiFetch(`/api/lists/${listId}/enrichment`, { cache: "no-store" });
    if (!res.ok) throw new Error("Linki could not check this list. Try again.");
    return (await res.json()).suggested as string[];
  }, [listId]);
  const again = useCallback(async () => {
    const res = await linkiFetch(`/api/enrichment/${id}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
    if (res.ok) begin((await res.json()).job);
  }, [id, begin]);
  return { ...state, suggest, begin, again };
}

export function EnrichDialog({ listId, targets, onClose, onStarted }: { listId: string; targets: string[]; onClose: () => void; onStarted: (job: EnrichmentJob) => void }) {
  const [contacts, setContacts] = useState<Preview[] | null>(null);
  const [websites, setWebsites] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  // One key for this dialog: pressing twice, or a lost answer, still makes one job.
  const [requestKey] = useState(() => crypto.randomUUID());

  const send = useCallback(async (action: "preview" | "start", ids: string[], sites: Record<string, string>) => {
    const res = await linkiFetch(`/api/lists/${listId}/enrichment`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, request_key: requestKey, contacts: ids.map(id => ({ id, ...(sites[id] === undefined ? {} : { domain: sites[id] }) })) }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error ?? "Linki could not check these contacts. Try again.");
    return data;
  }, [listId, requestKey]);
  const check = useCallback((sites: Record<string, string>) => send("preview", targets, sites).then(data => { setContacts(data.contacts); setError(""); }).catch((e: Error) => setError(e.message)), [send, targets]);
  useEffect(() => { void check({}); }, [check]);

  const ready = (contacts ?? []).filter(c => !c.problem);
  async function start(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    try { onStarted((await send("start", ready.map(c => c.target_id), Object.fromEntries(ready.map(c => [c.target_id, websites[c.target_id] ?? c.domain])))).job); }
    catch (e) { setError((e as Error).message); setBusy(false); }
  }
  return (
    <div className="modal modal-open" role="dialog" aria-modal="true" aria-labelledby="enrich-title">
      <form onSubmit={start} className="modal-box bg-base-200 border border-base-300 max-w-3xl">
        <h3 id="enrich-title" className="font-semibold text-base mb-1">Find work email addresses</h3>
        <p className="text-sm text-base-content/70">Check who is included and the website of each company.</p>
        {error && <p role="alert" className="mt-3 text-sm text-error">{error}</p>}
        {!contacts && !error && <p className="py-8 text-sm text-base-content/70"><span className="loading loading-spinner loading-xs mr-2" />Checking the selected contacts…</p>}
        {contacts && (
          <ul className="mt-4 divide-y divide-base-300 border border-base-300 rounded-lg">
            {contacts.map(c => (
              <li key={c.target_id} className="p-3 grid gap-2 sm:grid-cols-2">
                <div className="min-w-0">
                  <p className="text-sm font-medium">{c.name}</p>
                  <p className="text-xs text-base-content/70">{[c.title, c.company].filter(Boolean).join(" · ") || "No company saved"}</p>
                </div>
                <label className="block text-xs text-base-content/70">
                  Company website{c.domain || websites[c.target_id] ? "" : " (Linki looks for it when empty)"}
                  <input className="input input-bordered input-sm w-full mt-1 text-base-content" inputMode="url" placeholder="company.co.uk" maxLength={500}
                    value={websites[c.target_id] ?? c.domain} disabled={c.problem === "verified" || c.problem === "not_approved" || c.problem === "no_name"}
                    onChange={e => setWebsites(w => ({ ...w, [c.target_id]: e.target.value }))} onBlur={() => void check(websites)} />
                </label>
                {c.problem && <p className="text-xs text-warning sm:col-span-2">{PROBLEM[c.problem]}</p>}
              </li>
            ))}
          </ul>
        )}
        <div className="mt-4 text-sm text-base-content/70 space-y-1">
          <p>Linki finds the company&apos;s website and reads a few of its public pages. OpenEnrich on this server gets the first name, last name and website.</p>
          <p>Nobody is contacted, no paid service is used, and the rest of the list is not touched.</p>
        </div>
        <div className="modal-action">
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn btn-primary btn-sm" disabled={busy || !ready.length}>
            {busy ? "Starting…" : ready.length === (contacts?.length ?? 0) || !ready.length ? `Find ${ready.length || ""} ${ready.length === 1 ? "address" : "addresses"}`.replace("  ", " ") : `Find addresses for ${ready.length} of ${contacts?.length}`}
          </button>
        </div>
      </form>
    </div>
  );
}

const seen = (utc: string) => new Date(utc).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
const page = (url: string) => { const { hostname, pathname } = new URL(url); return hostname.replace(/^www\./, "") + (pathname === "/" ? "" : pathname); };

/** What is known about one address: how it was found, whose it is, and whether mail reaches it. Three questions, three answers. */
function Evidence({ item }: { item: EnrichmentItem }) {
  const e = item.evidence;
  if (!e) return null;
  const d = e.detail, address = item.email ?? e.candidate;
  return (
    <div className="min-w-0 text-sm space-y-1">
      {address && <p className="font-mono text-xs break-all">{address}</p>}
      <p className="text-xs text-base-content/70">{e.note}</p>
      {item.kept_email && <p className="text-xs">Linki keeps the confirmed address it already had: <span className="font-mono">{item.kept_email}</span></p>}
      {d && (
        <details className="text-xs text-base-content/70">
          <summary className="cursor-pointer w-fit text-primary">Evidence</summary>
          <dl className="mt-1.5 grid gap-x-3 gap-y-1 sm:grid-cols-[8rem_minmax(0,1fr)]">
            {address && <>
              <dt>How it was found</dt><dd className="text-base-content">{d.discovery ? DISCOVERY_LABEL[d.discovery] : "Not found"}</dd>
              <dt>Whose it is</dt><dd className="text-base-content">{ATTRIBUTION_LABEL[d.attribution]}</dd>
              <dt>Delivery</dt><dd className="text-base-content">{DELIVERABILITY_LABEL[d.deliverability]}</dd>
            </>}
            {(d.proof?.url ?? d.published_on) && <><dt>Page</dt><dd className="break-all"><a className="link link-primary" href={d.proof?.url ?? d.published_on!} target="_blank" rel="noopener noreferrer nofollow">{page(d.proof?.url ?? d.published_on!)}</a>{d.proof ? `, seen ${seen(d.proof.seen_at)}` : ""}</dd></>}
            {d.proof?.role && <><dt>Role shown there</dt><dd className="text-base-content">{d.proof.role}</dd></>}
            {!d.proof && d.person_named_on && <><dt>Person named on</dt><dd className="break-all"><a className="link link-primary" href={d.person_named_on} target="_blank" rel="noopener noreferrer nofollow">{page(d.person_named_on)}</a></dd></>}
            {d.company_mailbox && <><dt>Company mailbox</dt><dd><span className="font-mono text-base-content">{d.company_mailbox}</span>, shared, not this person&apos;s</dd></>}
            <dt>Website</dt><dd className="text-base-content">{d.website.found_by === "linki" ? (item.domain ? "Found by Linki from the company name" : `Not found. ${d.website.tried.length} addresses tried`) : "Entered or kept from before"}{d.pages_read ? `, ${d.pages_read} ${d.pages_read === 1 ? "page" : "pages"} read` : ""}</dd>
          </dl>
        </details>
      )}
    </div>
  );
}

/** `onAgain` opens the lookup for people whose result is not final. */
export function EnrichmentCard({ enrichment, onAgain }: { enrichment: Enrichment; onAgain: (targets: string[]) => void }) {
  const [busy, setBusy] = useState(false);
  const { job } = enrichment;
  if (!job) return null;
  const n = tally(job.items), open = job.status === "queued" || job.status === "running", unsettled = job.items.filter(i => i.outcome !== "verified" && i.outcome !== "excluded" && !i.kept_email).map(i => i.target_id);
  const totals: [string, number][] = [["Checked", n.checked], ["Confirmed work emails", n.confirmed], ["Candidates", n.candidates], ["Needs review", n.review], ["No address found", n.none]];
  return (
    <section aria-label="Email finder" className="mb-4 rounded-lg border border-base-300 bg-base-200">
      <div className="flex flex-wrap items-center gap-3 px-4 py-3">
        {open && <span className="loading loading-spinner loading-xs text-primary" />}
        <p role="status" className="text-sm font-medium">{open ? `Looking for addresses… ${n.checked} of ${job.items.length}` : job.status === "error" ? "Email finder stopped" : "Email finder finished"}</p>
        <div className="ml-auto flex gap-2">
          {job.status === "error" && <button type="button" className="btn btn-primary btn-xs" disabled={busy} onClick={() => { setBusy(true); void enrichment.again().finally(() => setBusy(false)); }}>Continue</button>}
          {job.status === "done" && unsettled.length > 0 && <button type="button" className="btn btn-outline btn-xs" onClick={() => onAgain(unsettled)}>Check {unsettled.length} again</button>}
          {job.status === "done" && (["csv", "xlsx"] as const).map(format => <a key={format} className="btn btn-outline btn-xs" href={linkiPath(`/api/enrichment/${job.id}/export?format=${format}`)} download>{format.toUpperCase()}</a>)}
        </div>
      </div>
      {n.checked > 0 && (
        <dl className="flex flex-wrap gap-x-8 gap-y-2 px-4 pb-3">
          {totals.map(([name, value]) => <div key={name} className="flex flex-row-reverse items-baseline gap-1.5"><dt className="text-xs text-base-content/70">{name}</dt><dd className="text-base font-semibold tabular-nums">{value}</dd></div>)}
        </dl>
      )}
      {job.error && <p role="alert" className="px-4 pb-3 text-sm">{job.error}</p>}
      <ul className="border-t border-base-300 divide-y divide-base-300">
        {job.items.map(i => (
          <li key={i.target_id} className="px-4 py-3 grid gap-1 md:grid-cols-[minmax(0,1fr)_8rem_minmax(0,2fr)] md:gap-4 md:items-start">
            <div className="min-w-0"><p className="text-sm font-medium">{i.first_name} {i.last_name}</p><p className="text-xs text-base-content/70 break-words">{[i.company, i.domain].filter(Boolean).join(", ")}</p></div>
            <span className={`justify-self-start px-2 py-0.5 rounded-md text-xs font-medium ${i.outcome ? TONE[i.outcome] : "bg-base-300 text-base-content"}`}>{i.outcome ? OUTCOME_LABEL[i.outcome] : open ? "Waiting" : "Not finished"}</span>
            <Evidence item={i} />
          </li>
        ))}
      </ul>
    </section>
  );
}
