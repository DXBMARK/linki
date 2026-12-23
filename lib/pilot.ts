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
  // Apollo
  [/^\/api\/lists\/[^/]+\/(import-apollo|apollo-enrich)$/, /./],
  [/^\/api\/integrations\/apollo-lists$/, /./],
  // Campaigns: drafts stay editable, nothing can start
  [/^\/api\/runs$/, /^POST$/],
  [/^\/api\/runs\/[^/]+\/(start|retry|enroll)$/, /./],
  // Email to people
  [/^\/api\/targets\/[^/]+\/emails$/, /^POST$/],
  [/^\/api\/inbox\/reply$/, /./],
  [/^\/api\/email-accounts\/[^/]+\/(send-test|test)$/, /./],
];

export function blockedInPilot(method: string, pathname: string): boolean {
  if (!pilotMode()) return false;
  const path = pathname.replace(/\/+$/, "");
  return BLOCKED.some(([route, methods]) => route.test(path) && methods.test(method));
}
