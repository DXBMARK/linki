// Official sign-in authenticates a member only. It never grants browser automation or data access.
export const LINKEDIN_DATA_ACCESS_REQUIRED = "LinkedIn data access requires a separately approved official API integration.";
export function linkedinBrowserAutomationAvailable(): boolean { return false; }
export function requireLinkedInBrowserAutomation(): void {
  if (!linkedinBrowserAutomationAvailable()) throw new Error(LINKEDIN_DATA_ACCESS_REQUIRED);
}
export function blockedLinkedInOperation(method: string, pathname: string): boolean {
  const path = pathname.replace(/\/+$/, "");
  if (/^\/api\/accounts\/[^/]+\/(li-stats|sync-accepted)$/.test(path)) return method !== "GET" && method !== "HEAD";
  if (/^\/api\/lists\/[^/]+\/(import|enrich|sync-status)$/.test(path)) return true;
  if (/^\/api\/targets\/[^/]+\/profile-scrape$/.test(path)) return true;
  if (path === "/api/runs") return method === "POST";
  if (/^\/api\/runs\/[^/]+\/(start|retry|enroll)$/.test(path)) return true;
  return false;
}
