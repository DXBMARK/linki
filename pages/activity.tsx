import Head from "next/head";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { RiDownloadLine } from "react-icons/ri";
import { linkiFetch, linkiPath } from "@/lib/app-path";
import type { Activity, ActivityKind, ActivitySource } from "@/lib/activity";

const KIND: Record<ActivityKind, string> = { import: "Import", list_sync: "List sync", account_sync: "Account numbers", email_lookup: "Email lookup", export: "Export" };
const SOURCE: Record<ActivitySource, string> = {
  browser_extension: "LinkedIn, in the operator's browser", server_session: "LinkedIn, by the server (no longer used)", apollo: "Apollo",
  company_websites: "Company websites, through OpenEnrich", csv_file: "CSV file", linki: "Linki", unknown: "Not recorded",
};
const STATUS: Record<string, [string, string]> = {
  done: ["Complete", "bg-success/15 text-success"], running: ["Running", "bg-info/15 text-info"], queued: ["Waiting", "bg-info/15 text-info"], scheduled: ["Scheduled", "bg-info/15 text-info"],
  paused: ["Paused", "bg-warning/15 text-warning"], incomplete: ["Incomplete", "bg-warning/15 text-warning"], canceled: ["Cancelled", "bg-base-300 text-base-content"], error: ["Failed", "bg-error/15 text-error"],
};
const COUNT: Record<string, string> = {
  on_linkedin: "On LinkedIn", read: "Read", added: "Added", matched: "Already known or matched", first_seen: "Status recorded first time", changed: "Status changed", unchanged: "Status unchanged", skipped: "Not in this list", unknown: "Without a status",
  records: "Records", known_added: "Known, added to list", already: "Already in list", rejected: "Rejected rows", accepted: "Invitation accepted", connections: "Connections", pending: "Invitations sent", profile_views: "Profile viewers", selected: "Selected", checked: "Checked", confirmed: "Confirmed", candidates: "Candidates",
};
const when = (utc: string) => new Date(utc.replace(" ", "T") + "Z").toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const FAILED = new Set(["error", "incomplete", "paused"]);

/** The two or three numbers that say what happened. */
function summary({ kind, counts: c }: Activity): string {
  const n = (value: number | null | undefined) => (value === null || value === undefined ? "unknown" : value.toLocaleString("en-GB"));
  if (kind === "account_sync") return `${n(c.connections)} connections`;
  if (kind === "email_lookup") return `${n(c.checked)} checked, ${n(c.confirmed)} confirmed`;
  if (kind === "export") return `${n(c.records)} records`;
  if (kind === "list_sync") return `${n(c.read)} read, ${n(c.changed)} changed`;
  return `${n(c.read)} read, ${n(c.added)} added`;
}

export default function ActivityPage() {
  const [items, setItems] = useState<Activity[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [only, setOnly] = useState<"all" | "attention">("all");
  const [open, setOpen] = useState<string | null>(null);
  const load = useCallback(async () => {
    const res = await linkiFetch("/api/activity", { cache: "no-store" });
    if (!res.ok) throw new Error();
    setItems((await res.json()).activity); setFailed(false);
  }, []);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- loading what the server knows
  useEffect(() => { load().catch(() => setFailed(true)); }, [load]);
  const shown = (items ?? []).filter(i => only === "all" || FAILED.has(i.status));

  return (
    <>
      <Head><title>Activity — Linki</title><meta name="robots" content="noindex, nofollow" /></Head>
      <div className="max-w-5xl">
        <div className="flex flex-wrap items-end gap-3 mb-5">
          <div className="flex-1 min-w-60">
            <h1 className="text-xl font-semibold">Activity</h1>
            <p className="text-sm text-base-content/70 mt-1">Every import, sync, email lookup and export, with what it did and where it stopped.</p>
          </div>
          <div role="group" aria-label="Show" className="join">
            {([["all", "All"], ["attention", "Needs attention"]] as const).map(([value, name]) => (
              <button key={value} type="button" data-tour={`activity-${value}`} aria-pressed={only === value} className={`btn btn-sm join-item ${only === value ? "btn-primary" : ""}`} onClick={() => setOnly(value)}>{name}</button>
            ))}
          </div>
          <a data-tour="activity-receipts" className="btn btn-sm btn-outline" href={linkiPath("/api/activity?format=receipts")} download><RiDownloadLine size={14} /> Receipts without names</a>
        </div>
        {failed && <p role="alert" className="text-sm mb-4">The activity could not be loaded. <button type="button" className="link link-primary" onClick={() => load().catch(() => setFailed(true))}>Try again</button></p>}
        {!items && !failed && <p className="text-sm text-base-content/70"><span className="loading loading-spinner loading-xs" /> Loading…</p>}
        {items && !shown.length && <p className="text-sm text-base-content/70 py-12 text-center">{only === "all" ? "Nothing has run yet. Import a list to start." : "Nothing needs your attention."}</p>}
        {shown.length > 0 && (
          <ul className="bg-base-200 border border-base-300 rounded-xl divide-y divide-base-300">
            {shown.map(item => {
              const [status, tone] = STATUS[item.status] ?? [item.status, "bg-base-300 text-base-content"], expanded = open === item.id;
              return (
                <li key={item.id}>
                  <button type="button" aria-expanded={expanded} aria-controls={`about-${item.id}`} onClick={() => setOpen(expanded ? null : item.id)}
                    className="w-full text-left px-4 py-3 grid gap-x-4 gap-y-1 grid-cols-[minmax(0,1fr)_auto] md:grid-cols-[8rem_minmax(0,1fr)_minmax(0,14rem)_6rem_7rem] md:items-center hover:bg-base-300/30">
                    <span className="text-sm font-medium">{KIND[item.kind]}</span>
                    <span className="text-sm truncate max-md:col-span-2 max-md:order-3">{item.about ?? item.list?.name ?? item.account?.name ?? "Deleted list"}</span>
                    <span className="text-sm text-base-content/70 tabular-nums max-md:order-4">{summary(item)}</span>
                    <span className={`justify-self-start max-md:justify-self-end max-md:order-2 px-2 py-0.5 rounded-md text-xs font-medium ${tone}`}>{status}</span>
                    <span className="text-xs text-base-content/70 tabular-nums md:text-right max-md:order-5 max-md:justify-self-end">{when(item.started_at)}</span>
                  </button>
                  {expanded && (
                    <div id={`about-${item.id}`} className="px-4 pb-4 text-sm space-y-3">
                      {item.error && <p className="bg-warning/10 border border-warning/40 rounded-lg px-3 py-2">{item.error}</p>}
                      <dl className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-x-6 gap-y-3">
                        {Object.entries(item.counts).map(([name, value]) => (
                          <div key={name}><dt className="text-xs text-base-content/70">{COUNT[name] ?? name}</dt><dd className="tabular-nums">{value === null ? "Unknown" : value.toLocaleString("en-GB")}</dd></div>
                        ))}
                        {item.now && <div><dt className="text-xs text-base-content/70">In the list now</dt><dd className="tabular-nums">{item.now.members.toLocaleString("en-GB")}{item.now.duplicates ? `, ${item.now.duplicates} twice` : ", nobody twice"}</dd></div>}
                      </dl>
                      <dl className="grid sm:grid-cols-2 gap-x-6 gap-y-1 text-xs text-base-content/70">
                        <div><dt className="inline">Source: </dt><dd className="inline text-base-content">{SOURCE[item.source]}{item.period ? `, ${item.period.toLowerCase()}` : ""}</dd></div>
                        {item.kind !== "email_lookup" && item.kind !== "export" && item.source !== "csv_file" && <div><dt className="inline">LinkedIn account: </dt><dd className="inline text-base-content">{item.account ? `${item.account.name}${item.account.profile ? ` (linkedin.com/in/${item.account.profile})` : ""}` : "not recorded"}</dd></div>}
                        <div><dt className="inline">Finished: </dt><dd className="inline text-base-content">{item.finished_at ? when(item.finished_at) : "not yet"}</dd></div>
                        {item.extension_version && <div><dt className="inline">Extension: </dt><dd className="inline text-base-content">{item.extension_version}</dd></div>}
                        {item.app_revision && <div><dt className="inline">Linki: </dt><dd className="inline text-base-content font-mono">{item.app_revision.split(", ").map(r => r.slice(0, 7)).join(", ")}</dd></div>}
                        <div><dt className="inline">Reference: </dt><dd className="inline text-base-content font-mono break-all">{item.id}</dd></div>
                      </dl>
                      {item.gaps.length > 0 && <p className="text-xs text-base-content/70">Not recorded at the time: {item.gaps.join(", ")}.</p>}
                      {item.kind === "email_lookup" && item.status === "done" && <a className="link link-primary text-sm mr-4" href={linkiPath(`/api/enrichment/${item.id}/export?format=csv`)} download>Download the results</a>}
                      {item.list && <Link className="link link-primary text-sm" href={`/lists/${item.list.id}`}>Open the list</Link>}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </>
  );
}
