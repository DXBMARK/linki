import { useCallback, useEffect, useState } from "react";
import { linkiFetch } from "@/lib/app-path";
import { canRead, compareVersions, type ExtensionRelease, type SeenExtension } from "@/lib/extension-version";
import type { JobKind, JobReport } from "@/lib/linkedin/browser-jobs";

// Talks to the Linki extension. Every request has its own ID; anything that arrives with another ID is ignored,
// so a late message from an earlier read can never land in the current one.

const SILENCE_LIMIT_MS = 400_000;

export interface ReadProgress { step: "sign-in" | "contract" | "reading" | "checking"; count?: number; total?: number; page?: number }
/** `current`: Linki can read with it. `twice`: another version answered as well, so each read would run two times. */
export interface LinkiExtension extends SeenExtension { current: boolean; twice?: boolean }
export interface AccountNumbers { profile: string; profile_after: string; connections: number; pending: number; profile_views: number; period: string | null }

type Incoming = { from: "linki-extension"; id?: string } & Record<string, unknown>;

function listen(onMessage: (message: Incoming) => void): () => void {
  const handler = (event: MessageEvent) => {
    if (event.source === window && event.origin === window.location.origin && event.data?.from === "linki-extension") onMessage(event.data);
  };
  window.addEventListener("message", handler);
  return () => window.removeEventListener("message", handler);
}
let installed: string | null = null;
/** The version that last answered on this page. It goes into the record of each read. */
export const installedExtension = (): string | null => installed;
const tell = (message: object) => window.postMessage({ from: "linki-page", ...message }, window.location.origin);

const REMEMBERED = "linki-extension";
/** The version this browser last had. Chrome does not say whether an extension that is silent was removed or only turned off. */
export function lastExtension(): string | null { try { return localStorage.getItem(REMEMBERED); } catch { return null; } }

/** The Linki extension in this browser: undefined while asking, null when it does not answer.
 * Chrome adds the extension to a page only while the page loads, so `ask` loads the page again. */
export function useLinkiExtension(): { extension: LinkiExtension | null | undefined; ask: () => void } {
  const [extension, setExtension] = useState<LinkiExtension | null | undefined>(undefined);
  useEffect(() => {
    const answers = new Map<string, SeenExtension>();
    const stop = listen(message => {
      if (message.type !== "ready" || typeof message.version !== "string") return;
      answers.set(message.version, { version: message.version, protocol: message.protocol, on: typeof message.on === "boolean" ? message.on : undefined });
      const [newest] = [...answers.values()].sort((a, b) => compareVersions(b.version, a.version) ?? 0), twice = answers.size > 1;
      installed = newest.version;
      try { localStorage.setItem(REMEMBERED, newest.version); } catch { /* a browser that keeps nothing */ }
      setExtension({ ...newest, twice, current: canRead(newest) && !twice });
    });
    tell({ type: "ping" });
    const silent = setTimeout(() => setExtension(known => known ?? null), 1_500);
    return () => { stop(); clearTimeout(silent); };
  }, []);
  const ask = useCallback(() => window.location.reload(), []);
  return { extension, ask };
}
/** What this Linki hands out: undefined while asking, null when it could not be asked. */
export function useExtensionRelease(): ExtensionRelease | null | undefined {
  const [release, setRelease] = useState<ExtensionRelease | null | undefined>(undefined);
  useEffect(() => {
    linkiFetch("/api/extension", { cache: "no-store" }).then(async res => setRelease(res.ok ? await res.json() : null)).catch(() => setRelease(null));
  }, []);
  return release;
}

interface Handlers {
  onProgress?: (progress: ReadProgress) => void;
  /** Stores a page or an account check. Its answer lets the extension go on. */
  onDelivery?: (message: Incoming) => Promise<{ stop?: string }>;
  signal?: AbortSignal;
}

/** Runs one read in the extension. Always settles, and always takes its listener and timer with it. */
export function readInBrowser(request: { op: "identify" | "list" | "stats"; profile?: string; url?: string; start_page?: number }, { onProgress, onDelivery, signal }: Handlers = {}): Promise<Record<string, unknown>> {
  const id = crypto.randomUUID();
  return new Promise((resolve, reject) => {
    let silence: ReturnType<typeof setTimeout>;
    const finish = (settle: () => void) => { clearTimeout(silence); stop(); signal?.removeEventListener("abort", cancel); settle(); };
    const fail = (message: string) => finish(() => reject(new Error(message)));
    const cancel = () => { tell({ type: "cancel", id }); fail("Stopped."); };
    const wait = () => { clearTimeout(silence); silence = setTimeout(() => { tell({ type: "cancel", id }); fail("The Linki extension stopped answering. Reload this page and continue."); }, SILENCE_LIMIT_MS); };
    const stop = listen(message => {
      if (message.id !== id) return;
      wait();
      if (message.type === "progress") onProgress?.(message as unknown as ReadProgress);
      if (message.type === "batch" || message.type === "check") {
        Promise.resolve(onDelivery ? onDelivery(message) : Promise.reject(new Error("Unexpected answer from the extension.")))
          .then(answer => tell({ type: "answer", id, seq: message.seq, ok: true, stop: answer.stop }))
          .catch(error => tell({ type: "answer", id, seq: message.seq, ok: false, error: error instanceof Error ? error.message : "Linki could not store what was read." }));
      }
      if (message.type === "done") {
        if (typeof message.error === "string") fail(message.error);
        else finish(() => resolve(message));
      }
    });
    if (signal?.aborted) return cancel();
    signal?.addEventListener("abort", cancel);
    wait();
    tell({ type: "start", id, ...request });
  });
}

/** Whose LinkedIn is signed in to this browser. */
export async function identifyInBrowser(onProgress?: (progress: ReadProgress) => void, signal?: AbortSignal): Promise<string> {
  const { profile } = await readInBrowser({ op: "identify" }, { onProgress, signal });
  if (typeof profile !== "string") throw new Error("LinkedIn did not show whose profile is signed in to this browser.");
  return profile;
}

/** The counters of the given profile, read while it was signed in from start to end. */
export async function numbersInBrowser(profile: string, onProgress?: (progress: ReadProgress) => void, signal?: AbortSignal): Promise<AccountNumbers> {
  return await readInBrowser({ op: "stats", profile }, { onProgress, signal }) as unknown as AccountNumbers;
}

async function post<Answer>(path: `/api/${string}`, body: object, tries = 1): Promise<Answer> {
  for (let left = tries; ; left--) {
    try {
      const res = await linkiFetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const answer = await res.json().catch(() => ({}));
      if (res.ok) return answer as Answer;
      // A gateway or server hiccup is worth another try: each step can be repeated without counting twice.
      if (res.status < 500 || left <= 1) throw Object.assign(new Error(answer.error ?? "Linki could not store what was read."), { final: true });
    } catch (error) {
      if (left <= 1 || (error as { final?: boolean }).final) throw error instanceof TypeError ? new Error("Linki could not be reached. Check the connection, then continue.") : error;
    }
    await new Promise(resolve => setTimeout(resolve, 2_000));
  }
}

/** Reads a list through the extension, page by page. Whatever happens, the job on the server says where it stands. */
export async function runListJob(input: { listId: string; kind: JobKind; url: string; accountId: string; onProgress: (progress: ReadProgress) => void; signal?: AbortSignal }): Promise<JobReport> {
  const { job, profile } = await post<{ job: JobReport; profile: string }>(`/api/lists/${input.listId}/browser-jobs`, { kind: input.kind, url: input.url, account_id: input.accountId, extension_version: installed });
  const step = <Answer,>(body: object) => post<Answer>(`/api/browser-jobs/${job.id}`, body, 4);
  let report: JobReport = job;
  try {
    const { stopped } = await readInBrowser({ op: "list", profile, url: job.url, start_page: job.next_page }, {
      signal: input.signal,
      onProgress: progress => input.onProgress({ ...progress, ...(progress.count === undefined ? {} : { count: job.read + progress.count }) }),
      async onDelivery(message) {
        if (message.type === "batch") return step<{ stop?: string }>({ action: "batch", page: message.page, total: message.total, leads: message.leads });
        report = (await step<{ job: JobReport }>({ action: "confirm", profile: message.profile, last: message.last })).job;
        return {};
      },
    });
    if (stopped === "limit") report = (await step<{ job: JobReport }>({ action: "pause", reason: "Today's import limit is used up. Continue tomorrow; it carries on where it stopped." })).job;
    return report;
  } catch (failure) {
    const reason = failure instanceof Error ? failure.message : "Stopped.";
    // A job the server already closed keeps its own outcome.
    report = (await step<{ job: JobReport }>({ action: "pause", reason }).catch(() => ({ job: { ...report, status: "paused" as const, error: reason } }))).job;
    return report;
  }
}
