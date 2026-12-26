import { deploymentProfile } from "@/lib/internal-eval-policy";

export async function register() {
  // Only run on the Node.js server runtime, not in the browser/edge
  if (process.env.NEXT_RUNTIME === "nodejs" && deploymentProfile(process.env.LINKI_DEPLOYMENT_PROFILE) === "normal") {
    try {
      // A new server needs its database before the first account can be made. See docs/accounts-and-guides.md.
      (await import("@/lib/db")).getDb();
    } catch (err) {
      console.error("[instrumentation] The database could not be opened:", err);
    }
    try {
      const { ensureGlobalRunnerStarted } = await import("@/lib/linkedin/runner");
      ensureGlobalRunnerStarted();
    } catch (err) {
      console.error("[instrumentation] Failed to start runner:", err);
    }
  }
}
