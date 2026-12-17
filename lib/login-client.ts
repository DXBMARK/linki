import type { LoginResult } from "./linkedin/session";

type Job = { id: string; state: "pending" | "failed" } | { id: string; state: "complete"; result: LoginResult };

async function readJob(res: Response): Promise<Job> {
  if (!res.ok) throw new Error(`Login request failed (HTTP ${res.status}). No automatic retry was sent.`);
  if (!/^application\/json(?:\s*;|$)/i.test(res.headers.get("content-type") ?? "")) throw new Error("Unexpected login response.");
  let data: unknown;
  try { data = await res.json(); } catch { throw new Error("Invalid login response."); }
  if (!data || typeof data !== "object") throw new Error("Invalid login status.");
  const job = data as Partial<Job>;
  if (typeof job.id !== "string" || !/^[a-f0-9-]{36}$/.test(job.id)) throw new Error("Invalid login job.");
  if (job.state === "pending" || job.state === "failed") return job as Job;
  if (job.state === "complete" && job.result && typeof job.result === "object") {
    const r = job.result;
    if (r.status === "authenticated" || (r.status === "error" && typeof r.message === "string") ||
        (r.status === "challenge" && ["otp","app","captcha","unknown"].includes(r.kind) && typeof r.message === "string")) return job as Job;
  }
  throw new Error("Invalid login status.");
}

export async function waitForLoginJob(
  start: () => Promise<Response>,
  poll: (id: string) => Promise<Response>,
  pause: () => Promise<void> = () => new Promise(resolve => setTimeout(resolve, 2000)),
): Promise<LoginResult> {
  const deadline = Date.now() + 120_000;
  let job = await readJob(await start());
  const id = job.id;
  for (let i = 0; ; i++) {
    if (job.state === "complete") return job.result;
    if (job.state === "failed") throw new Error("Authentication did not complete.");
    if (i >= 60 || Date.now() >= deadline) throw new Error("Login is still running. No automatic retry was sent.");
    await pause();
    job = await readJob(await poll(id));
    if (job.id !== id) throw new Error("Login job changed unexpectedly.");
  }
}
