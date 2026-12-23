// Browser automation runs on the operator's own LinkedIn session. It is off unless the
// server explicitly opts in; official OIDC sign-in alone never turns it on.
export const LINKEDIN_DATA_ACCESS_REQUIRED = "LinkedIn automation is turned off on this server.";
/** Server-only: always false in client bundles. UI reads GET /api/linkedin/automation. */
export function linkedinBrowserAutomationAvailable(): boolean {
  return process.env.LINKI_LINKEDIN_AUTOMATION === "enabled";
}
export function requireLinkedInBrowserAutomation(): void {
  if (!linkedinBrowserAutomationAvailable()) throw new Error(LINKEDIN_DATA_ACCESS_REQUIRED);
}
export function blockedLinkedInOperation(method: string, pathname: string): boolean {
  if (linkedinBrowserAutomationAvailable()) return false;
  const path = pathname.replace(/\/+$/, "");
  if (/^\/api\/accounts\/[^/]+\/(login|authenticate|browser-stats|browser-profile)$/.test(path)) return true;
  if (/^\/api\/accounts\/[^/]+\/(li-stats|sync-accepted)$/.test(path)) return method !== "GET" && method !== "HEAD";
  if (/^\/api\/lists\/[^/]+\/(import|enrich|sync-status)$/.test(path)) return true;
  if (/^\/api\/lists\/[^/]+\/browser-jobs$/.test(path) || /^\/api\/browser-jobs\/[^/]+$/.test(path)) return method !== "GET" && method !== "HEAD";
  if (/^\/api\/targets\/[^/]+\/profile-scrape$/.test(path)) return true;
  if (path === "/api/runs") return method === "POST";
  if (/^\/api\/runs\/[^/]+\/(start|retry|enroll)$/.test(path)) return true;
  return false;
}
