import { randomUUID } from "node:crypto";
import type { LinkedInStats } from "./linkedin/li-stats";

type Job = { id: string; state: "pending" | "failed"; reason?: "redirect" } | { id: string; state: "complete"; stats: LinkedInStats };
type Entry = { account: string; job: Job; finishedAt?: number };

// The self-hosted runtime has one worker. Keep at most one browser operation
// outstanding and retain only its latest result. A restart invalidates job IDs.
export function createSyncJobs() {
  let entry: Entry | undefined;
  function get(account: string, id: string): Job | null {
    if (entry?.finishedAt && Date.now() - entry.finishedAt > 300_000) entry = undefined;
    return entry?.account === account && entry.job.id === id ? entry.job : null;
  }
  function start(account: string, work: () => Promise<LinkedInStats>): Job | { state: "busy" } {
    if (entry?.job.state === "pending") {
      return entry.account === account ? entry.job : { state: "busy" };
    }
    const current: Entry = { account, job: { id: randomUUID(), state: "pending" } };
    entry = current;
    void Promise.resolve().then(work).then(
      stats => { current.job = { id: current.job.id, state: "complete", stats }; current.finishedAt = Date.now(); },
      error => {
        const reason = error instanceof Error && error.message.includes("ERR_TOO_MANY_REDIRECTS") ? "redirect" as const : undefined;
        current.job = { id: current.job.id, state: "failed", ...(reason ? { reason } : {}) };
        current.finishedAt = Date.now();
      },
    );
    return current.job;
  }
  return { get, start };
}
