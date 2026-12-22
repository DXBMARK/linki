export type SessionCookie = {
  name: string; value: string; domain: string; path: string;
  expires: number; httpOnly: boolean; secure: boolean; sameSite: "Lax" | "None" | "Strict";
};

const VALUE = /^[\x21\x23-\x2b\x2d-\x3a\x3c-\x5b\x5d-\x7e]+$/;
const NAME = /^[!#$%&'*+.^_`|~0-9A-Za-z-]{1,128}$/;

// LinkedIn scopes these to www.linkedin.com. Stored on the parent domain they survive next to the
// replacements LinkedIn sends, and every request then carries both values.
const WWW_COOKIES = new Set(["li_at", "JSESSIONID", "li_a", "li_rm", "timezone", "li_theme", "li_theme_set"]);
const WWW = ".www.linkedin.com";

/** Move session cookies saved by earlier versions to the domain LinkedIn uses. */
export function scopeSessionCookies<T extends { cookies?: { name: string; domain: string }[] }>(state: T): T {
  if (!Array.isArray(state?.cookies)) return state;
  const current = new Set(state.cookies.filter(c => c.domain === WWW || c.domain === "www.linkedin.com").map(c => c.name));
  const cookies = state.cookies
    .filter(c => !(WWW_COOKIES.has(c.name) && c.domain === ".linkedin.com" && current.has(c.name)))
    .map(c => WWW_COOKIES.has(c.name) && c.domain === ".linkedin.com" ? { ...c, domain: WWW } : c);
  return { ...state, cookies };
}

/** Build Playwright storage state from an operator-supplied session; null when malformed. */
export function sessionStateFromInput(input: unknown): { cookies: SessionCookie[]; origins: [] } | null {
  if (!input || typeof input !== "object") return null;
  const { li_at, document_cookie = "" } = input as { li_at?: unknown; document_cookie?: unknown };
  if (typeof li_at !== "string" || typeof document_cookie !== "string" || document_cookie.length > 16_000) return null;
  const session = li_at.trim().replace(/^"(.*)"$/, "$1");
  if (session.length < 20 || session.length > 4096 || !VALUE.test(session)) return null;
  const cookie = (name: string, value: string, httpOnly: boolean): SessionCookie =>
    ({ name, value, domain: WWW_COOKIES.has(name) ? WWW : ".linkedin.com", path: "/", expires: -1, httpOnly, secure: true, sameSite: "None" });
  const cookies = new Map([["li_at", cookie("li_at", session, true)]]);
  for (const part of document_cookie.split(";")) {
    const at = part.indexOf("=");
    if (at < 1) continue;
    const name = part.slice(0, at).trim(), value = part.slice(at + 1).trim();
    if (name !== "li_at" && NAME.test(name) && value) cookies.set(name, cookie(name, value, false));
  }
  return { cookies: [...cookies.values()], origins: [] };
}

/** A LinkedIn URL alone does not prove sign-in; the session cookie must exist too. */
export function hasLinkedInSession(cookies: { name: string; value: string; domain: string }[]): boolean {
  return cookies.some(c => c.name === "li_at" && c.value.length > 0 && /^\.?(www\.)?linkedin\.com$/.test(c.domain));
}
