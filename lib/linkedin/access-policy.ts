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

// A LinkedIn session kept on the server is a second, separate choice. The operator's own browser reads lists and
// numbers without it. Email campaigns do not need it either.
export const LINKEDIN_SERVER_OFF = "Automatic LinkedIn actions from the server are turned off. Lists and numbers are read with the Linki extension in your own browser.";
export function linkedinServerAvailable(): boolean {
  return linkedinBrowserAutomationAvailable() && process.env.LINKI_LINKEDIN_SERVER === "enabled";
}
export function requireLinkedInServer(): void {
  requireLinkedInBrowserAutomation();
  if (!linkedinServerAvailable()) throw new Error(LINKEDIN_SERVER_OFF);
}
const SERVER_SESSION = [/^\/api\/accounts\/[^/]+\/(login|authenticate|li-stats|sync-accepted)$/, /^\/api\/lists\/[^/]+\/(import|enrich|sync-status)$/, /^\/api\/targets\/[^/]+\/profile-scrape$/];
/** Requests that would use a LinkedIn session on the server, while that is off. */
export function blockedServerSession(method: string, pathname: string): boolean {
  if (linkedinServerAvailable() || method === "GET" || method === "HEAD") return false;
  const path = pathname.replace(/\/+$/, "");
  return SERVER_SESSION.some(route => route.test(path));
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
