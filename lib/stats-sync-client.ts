import type { LinkedInStats } from "./linkedin/li-stats";

type SyncState = {id:string;state:"pending"|"failed";reason?:"redirect"} | {id:string;state:"complete";stats:LinkedInStats};

function validStats(value: unknown): value is LinkedInStats {
  return typeof value === "object" && value !== null &&
    ["connections", "pending", "profile_views"].every(key => {
      const n = (value as Record<string, unknown>)[key];
      return typeof n === "number" && Number.isSafeInteger(n) && n >= 0;
    });
}
async function readJson(response: Response): Promise<unknown> {
  if (!response.ok) {
    // Do not display upstream HTML, credentials or internal exception details.
    throw new Error(`Sync request failed (HTTP ${response.status}).`);
  }
  if (!/^application\/json(?:\s*;|$)/i.test(response.headers.get("content-type") ?? "")) {
    throw new Error("Sync returned an unexpected response.");
  }
  try { return await response.json(); } catch { throw new Error("Sync returned invalid JSON."); }
}
async function readJob(response: Response): Promise<SyncState> {
  const data = await readJson(response);
  if (!data || typeof data !== "object") throw new Error("Invalid sync status.");
  const job = data as Partial<SyncState>;
  if (typeof job.id !== "string" || !/^[a-f0-9-]{36}$/.test(job.id)) throw new Error("Invalid sync job.");
  if (job.state === "pending" || job.state === "failed") return job as SyncState;
  if (job.state === "complete" && validStats(job.stats)) return job as SyncState;
  throw new Error("Invalid sync status.");
}

export async function waitForStatsSync(
  start: () => Promise<Response>,
  poll: (id: string) => Promise<Response>,
  pause: () => Promise<void> = () => new Promise(resolve => setTimeout(resolve, 2000)),
): Promise<LinkedInStats> {
  let job = await readJob(await start());
  const id = job.id;
  for (let attempt = 0; ; attempt++) {
    if (job.state === "complete") return job.stats;
    if (job.state === "failed") {
      if (job.reason === "redirect") throw new Error("LinkedIn redirected repeatedly. Check the connected account in Settings. Existing statistics are unchanged.");
      throw new Error("Sync failed on the server. Existing statistics are unchanged.");
    }
    if (attempt >= 90) throw new Error("Sync is still running. Check again later; no automatic restart was sent.");
    await pause();
    job = await readJob(await poll(id));
    if (job.id !== id) throw new Error("Sync job changed unexpectedly.");
  }
}
