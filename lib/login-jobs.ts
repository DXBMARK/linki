import { randomUUID } from "node:crypto";
import type { LoginResult } from "./linkedin/session";

type Step = "start" | "verify" | "await";
type Job = { id: string; state: "pending" | "failed" } | { id: string; state: "complete"; result: LoginResult };
type Entry = { owner: string; account: string; step: Step; job: Job; finishedAt?: number };

// One outstanding authentication operation per server process. No credentials
// or challenge codes are retained in job metadata. Jobs are operator-scoped.
export function createLoginJobs(now = Date.now) {
  let entry: Entry | undefined;
  const expire = () => {
    if (entry?.finishedAt !== undefined && now() - entry.finishedAt >= 600_000) entry = undefined;
  };
  function get(owner: string, account: string, id: string): Job | null {
    expire();
    return entry?.owner === owner && entry.account === account && entry.job.id === id ? entry.job : null;
  }
  function start(owner: string, account: string, step: Step, work: () => Promise<LoginResult>): Job | { state: "busy" | "no-challenge" } {
    expire();
    const owns = entry?.owner === owner && entry.account === account;
    if (entry?.job.state === "pending") {
      return owns && entry.step === step ? entry.job : { state: "busy" };
    }
    const challenge = entry?.job.state === "complete" && entry.job.result.status === "challenge" && entry.job.result.kind !== "captcha";
    if (challenge && !owns) return { state: "busy" };
    if (step !== "start" && !(owns && challenge)) return { state: "no-challenge" };
    const current: Entry = { owner, account, step, job: { id: randomUUID(), state: "pending" } };
    entry = current;
    void Promise.resolve().then(work).then(
      result => { current.job = { id: current.job.id, state: "complete", result }; current.finishedAt = now(); },
      () => { current.job = { id: current.job.id, state: "failed" }; current.finishedAt = now(); },
    );
    return current.job;
  }
  return { get, start };
}
