import { useCallback, useEffect, useRef, useState } from "react";
import { linkiFetch } from "@/lib/app-path";
import { runListJob, type ReadProgress } from "@/lib/use-browser-import";
import type { JobKind, JobReport } from "@/lib/linkedin/browser-jobs";

export interface ListReads {
  /** The latest import and sync of this list that ran in a browser. */
  latest: { import: JobReport | null; sync: JobReport | null };
  /** What this page is reading right now. */
  active: { kind: JobKind; progress: ReadProgress | null } | null;
  start: (kind: JobKind, url: string, accountId: string) => Promise<JobReport>;
  stop: () => void;
}

/** Reads a list in this browser and keeps what the server knows about it. `onChange` runs after leads may have changed. */
export function useListReads(listId: string, onChange: () => Promise<unknown>): ListReads {
  const [latest, setLatest] = useState<ListReads["latest"]>({ import: null, sync: null });
  const [active, setActive] = useState<ListReads["active"]>(null);
  const controller = useRef<AbortController | null>(null);

  const load = useCallback(async () => {
    const res = await linkiFetch(`/api/lists/${listId}/browser-jobs`, { cache: "no-store" });
    if (res.ok) setLatest(await res.json());
  }, [listId]);
  useEffect(() => {
    // Loading what the server already knows about this list.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load().catch(() => {});
    return () => controller.current?.abort();
  }, [load]);

  const elsewhere = !active && [latest.import, latest.sync].some(job => job?.status === "running");
  useEffect(() => {
    if (!elsewhere) return;
    const timer = setInterval(() => void load().then(onChange).catch(() => {}), 5_000);
    return () => clearInterval(timer);
  }, [elsewhere, load, onChange]);

  const start = useCallback(async (kind: JobKind, url: string, accountId: string) => {
    const own = new AbortController();
    controller.current = own;
    setActive({ kind, progress: null });
    try {
      return await runListJob({ listId, kind, url, accountId, signal: own.signal, onProgress: progress => setActive({ kind, progress }) });
    } finally {
      controller.current = null;
      setActive(null);
      await load().catch(() => {});
      await onChange();
    }
  }, [listId, load, onChange]);
  const stop = useCallback(() => controller.current?.abort(), []);
  return { latest, active, start, stop };
}

const STEP: Record<ReadProgress["step"], string> = {
  "sign-in": "Waiting for you to sign in on the LinkedIn tab",
  contract: "Waiting for you to choose the Sales Navigator contract on the LinkedIn tab",
  reading: "Reading leads",
  checking: "Checking that the same LinkedIn account is still signed in",
};
const number = (n: number) => n.toLocaleString("en-GB");
const when = (utc: string) => new Date(utc.replace(" ", "T") + "Z").toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/** What an import or sync did, in the operator's words. */
export function describeJob(job: JobReport): string {
  const parts = job.kind === "import"
    ? [`${number(job.added)} added`, `${number(job.matched - job.added)} already in this list`]
    : [`${number(job.matched)} matched`, `${number(job.skipped)} not in this list`];
  if (job.first_seen) parts.push(`${number(job.first_seen)} connection status recorded for the first time`);
  parts.push(`${number(job.changed)} connection status changed`, `${number(job.unchanged)} unchanged`);
  if (job.unknown) parts.push(`${number(job.unknown)} without a connection status`);
  if (job.accepted) parts.push(`${number(job.accepted)} accepted your invitation`);
  if (job.missing) parts.push(`${number(job.missing)} in this list but not on LinkedIn's`);
  return parts.join(" · ");
}

const TITLE: Record<JobReport["status"], (what: string) => string> = {
  running: what => `${what} is running in another tab`,
  paused: what => `${what} paused`,
  done: what => `${what} complete`,
  incomplete: what => `${what} incomplete`,
  error: what => `${what} stopped`,
};
const TONE: Record<JobReport["status"], string> = {
  running: "border-info/40 bg-info/10", paused: "border-warning/40 bg-warning/10", done: "border-success/40 bg-success/10",
  incomplete: "border-warning/40 bg-warning/10", error: "border-error/40 bg-error/10",
};

export function BrowserJobCards({ reads, canStart, onContinue }: { reads: ListReads; canStart: boolean; onContinue: (job: JobReport) => void }) {
  const { active, latest } = reads;
  if (active) {
    const { progress } = active;
    const pct = progress?.total ? Math.min(100, Math.round(((progress.count ?? 0) / progress.total) * 100)) : 0;
    return (
      <section aria-live="polite" className="mb-4 p-4 rounded-lg bg-primary/10 border border-primary/30">
        <div className="flex items-center gap-2 mb-2">
          <span className="loading loading-spinner loading-xs text-primary" />
          <span className="text-sm font-medium flex-1">{progress ? STEP[progress.step] : "Opening LinkedIn"}…</span>
          {progress?.total ? <span className="text-xs tabular-nums text-base-content/70">{number(progress.count ?? 0)} of {number(progress.total)}</span> : null}
          <button type="button" className="btn btn-ghost btn-xs" onClick={reads.stop}>Pause</button>
        </div>
        <progress className="progress progress-primary w-full h-1.5" value={pct} max={100} aria-label="Leads read" />
        <p className="text-xs text-base-content/70 mt-2">Linki reads the list in a LinkedIn tab of this browser. Keep both tabs open. If it stops, it can continue from the last checked page.</p>
      </section>
    );
  }
  const jobs = [latest.import, latest.sync].filter((job): job is JobReport => job !== null).sort((a, b) => b.updated_at.localeCompare(a.updated_at));
  return jobs.map(job => {
    const what = job.kind === "import" ? "Import" : "Sync";
    return (
      <section key={job.id} role={job.status === "error" ? "alert" : undefined} className={`mb-3 px-4 py-3 rounded-lg border text-sm ${TONE[job.status]}`}>
        <div className="flex items-center gap-3 flex-wrap">
          <span className="font-medium">{TITLE[job.status](what)}</span>
          <span className="tabular-nums text-base-content/70">{number(job.read)}{job.total ? ` of ${number(job.total)}` : ""} read</span>
          <span className="text-xs text-base-content/70 ml-auto">{when(job.updated_at)}</span>
          {job.status === "paused" && <button type="button" className="btn btn-primary btn-xs" disabled={!canStart} onClick={() => onContinue(job)}>Continue</button>}
        </div>
        {job.read > 0 && <p className="mt-1 text-base-content/70">{describeJob(job)}</p>}
        {job.error && <p className="mt-1">{job.error}</p>}
      </section>
    );
  });
}
