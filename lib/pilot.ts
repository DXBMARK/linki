// The client pilot shows and allows only what has been demonstrated: reading lists and account numbers in the
// operator's browser, enrichment through OpenEnrich, and export. Nothing leaves Linki towards a lead.
export const PILOT_REASON = "Not available in this pilot. Outreach, server LinkedIn sessions and Apollo are turned off.";

/** Server-only. */
export function pilotMode(): boolean {
  return process.env.LINKI_PILOT === "enabled";
}

const BLOCKED: Array<[RegExp, RegExp]> = [
  // LinkedIn sessions on the server
  [/^\/api\/accounts\/[^/]+\/(login|authenticate|li-stats|sync-accepted)$/, /./],
  [/^\/api\/lists\/[^/]+\/(import|enrich|sync-status)$/, /./],
  [/^\/api\/targets\/[^/]+\/profile-scrape$/, /./],
  // Sending and outside providers have their own rules in lib/limits.ts, which the pilot keeps off as well.
];

export function blockedInPilot(method: string, pathname: string): boolean {
  if (!pilotMode()) return false;
  const path = pathname.replace(/\/+$/, "");
  return BLOCKED.some(([route, methods]) => route.test(path) && methods.test(method));
}
