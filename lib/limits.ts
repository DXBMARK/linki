import { pilotMode, PILOT_REASON } from "./pilot.ts";

// Server-only. What this server may do, each decided by itself and apart from how the screens look (LINKI_PILOT).
// Every one is off until its variable says exactly "enabled", so a missing or mistyped setting never opens anything.
// The pilot keeps all of them off. LinkedIn sessions on the server have their own rule in lib/linkedin/access-policy.ts.
const on = (name: string) => !pilotMode() && process.env[name] === "enabled";

/** Email and LinkedIn messages to people, and the mailbox checks that go with them. */
export const sendingAllowed = (): boolean => on("LINKI_SENDING");
/** Paid or outside data providers. A saved key alone never allows a call. */
export const providersAllowed = (): boolean => on("LINKI_PROVIDERS");
/** The email finder for every contact. Otherwise only for the contacts named in LINKI_ENRICH_APPROVED. */
export const everyoneAllowed = (): boolean => on("LINKI_ENRICH_EVERYONE");

export const SENDING_OFF = "Sending is turned off on this server. Nothing was sent.";
export const PROVIDERS_OFF = "Outside data providers are turned off on this server. Nothing was sent to them.";

const SENDS: Array<[RegExp, RegExp]> = [
  [/^\/api\/runs$/, /^POST$/],
  [/^\/api\/runs\/[^/]+\/(start|retry|enroll)$/, /./],
  [/^\/api\/targets\/[^/]+\/emails$/, /^POST$/],
  [/^\/api\/inbox\/(reply|check)$/, /./],
  [/^\/api\/email-accounts\/[^/]+\/(send-test|test)$/, /./],
];
const ASKS_PROVIDERS = [/^\/api\/lists\/[^/]+\/(import-apollo|apollo-enrich)$/, /^\/api\/integrations\/apollo-lists$/];

/** Why this request is refused here, or null. */
export function refusedHere(method: string, pathname: string): string | null {
  const path = pathname.replace(/\/+$/, "");
  if (!sendingAllowed() && SENDS.some(([route, methods]) => route.test(path) && methods.test(method))) return pilotMode() ? PILOT_REASON : SENDING_OFF;
  if (!providersAllowed() && ASKS_PROVIDERS.some(route => route.test(path))) return pilotMode() ? PILOT_REASON : PROVIDERS_OFF;
  return null;
}
