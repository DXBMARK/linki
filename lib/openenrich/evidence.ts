// What counts as proof that an address belongs to a person. Everything here is pure, so each rule has a test.

export const PROVIDER = "OpenEnrich 0.1.0";

export type Outcome = "verified" | "candidate" | "catch_all" | "unknown" | "not_found" | "needs_review" | "failed" | "excluded";

export interface Evidence {
  outcome: Outcome;
  /** A short code for tests and reports, and the same thing in the operator's words. */
  reason: string;
  note: string;
  candidate: string | null;
  company: { domain: string; title: string | null; named: boolean; website: boolean; accepts_mail: boolean } | null;
  discovery: { method: string; pattern: string | null } | null;
  attribution: "full_name" | "initials" | "none";
  /** No mailbox is probed in the pilot, so this stays "not_checked" unless OpenEnrich already knows. */
  catch_all: "yes" | "no" | "not_checked";
  provider: string;
  cost: number;
  checked_at: string;
}
export interface Company { domain: string; title?: string; description?: string; mx: string[]; catchAll?: boolean; hasWebsite: boolean }
export interface Found { email: string | null; domain: string; verified: boolean; source: string | null; method: string | null; pattern: string | null; cost: number }

const plain = (text: string) => text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();

const DOMAIN = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{1,62}$/;
const RESERVED = /\.(?:test|invalid|example|local|localhost|internal|intranet|lan|home|corp|arpa|onion)$/;
const PERSONAL = /^(?:gmail|googlemail|hotmail|outlook|live|yahoo|icloud|me|mac|aol|protonmail|proton|gmx|mail|yandex|zoho|pm|tutanota|tuta|fastmail|btinternet|sky|msn)\.(?:com|net|org|me|co\.[a-z]{2}|[a-z]{2})$/;
const NOT_A_COMPANY = /(?:^|\.)(?:linkedin\.com|facebook\.com|instagram\.com|x\.com|twitter\.com|google\.com|youtube\.com|wikipedia\.org)$/;

/** The company's domain from what an operator typed: "https://www.acme.co.uk/about" is "acme.co.uk". Null if it cannot be one. */
export function companyDomain(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 500) return null;
  const domain = value.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").split(/[/?#]/)[0].replace(/\.$/, "");
  return DOMAIN.test(domain) && domain.length <= 253 && !RESERVED.test(domain) && !PERSONAL.test(domain) && !NOT_A_COMPANY.test(domain) ? domain : null;
}

const HONORIFIC = /^(?:mr|mrs|ms|miss|dr|prof|sir|dame|lord|lady)$/;
/** First and last name, without titles, letters after the name, brackets or symbols. Null when there are not two names. */
export function personName(target: { first_name?: string | null; last_name?: string | null; full_name?: string | null }): { first: string; last: string } | null {
  const given = target.first_name?.trim() && target.last_name?.trim() ? `${target.first_name} ${target.last_name}` : target.full_name ?? "";
  const words = given.normalize("NFC").replace(/\([^)]*\)|\[[^\]]*\]/g, " ").split(",")[0].split(/\s+/)
    .map(word => word.replace(/[^\p{L}\p{M}'’-]/gu, "")).filter(word => /\p{L}{2}/u.test(word) && !HONORIFIC.test(word.toLowerCase()));
  if (words.length < 2) return null;
  const [first, last] = [words[0], words[words.length - 1]];
  return first.length <= 120 && last.length <= 120 ? { first, last } : null;
}

const LEGAL = new Set(["ltd", "limited", "llc", "llp", "plc", "inc", "corp", "corporation", "gmbh", "ag", "sa", "bv", "pjsc", "psc", "fze", "fzco", "fzc", "dmcc", "co", "company", "group", "holdings", "holding", "the", "and", "of", "uk", "uae", "international", "global"]);
const words = (text: string) => plain(text).split(/[^a-z0-9]+/).filter(Boolean);
/** Whether the website names the company the person works for. */
export function namesCompany(company: string | null | undefined, site: Company): boolean {
  const all = words(company ?? ""), name = all.filter(word => !LEGAL.has(word));
  const wanted = name.length ? name : all;
  if (!wanted.length) return false;
  const label = site.domain.split(".")[0].replaceAll("-", "");
  const seen = new Set(words(`${site.title ?? ""} ${site.description ?? ""}`));
  return wanted.join("") === label || wanted.every(word => seen.has(word));
}

/** How strongly the part before the @ points to this person. */
export function attribution(email: string, name: { first: string; last: string }): Evidence["attribution"] {
  const letters = (text: string) => plain(text).replace(/[^a-z]/g, "");
  const local = plain(email.split("@")[0]).replace(/[^a-z]/g, ""), first = letters(name.first), last = letters(name.last);
  if (first.length > 1 && last.length > 1 && (local === first + last || local === last + first)) return "full_name";
  return local === first[0] + last || local === last + first[0] || local === first + last[0] || local === first || local === last ? "initials" : "none";
}

const at = (domain: string, email: string) => { const host = email.split("@")[1]; return host === domain || !!host?.endsWith("." + domain); };

export function judge(person: { first: string; last: string; company: string | null; domain: string }, site: Company, found: Found | null, now: string): Evidence {
  const named = namesCompany(person.company, site), acceptsMail = site.mx.length > 0;
  const result = (outcome: Outcome, reason: string, note: string, extra: Partial<Evidence> = {}): Evidence => ({
    outcome, reason, note, candidate: null,
    company: { domain: site.domain, title: site.title?.slice(0, 200) ?? null, named, website: site.hasWebsite, accepts_mail: acceptsMail },
    discovery: null, attribution: "none", catch_all: site.catchAll === true ? "yes" : site.catchAll === false ? "no" : "not_checked",
    provider: PROVIDER, cost: found?.cost ?? 0, checked_at: now, ...extra,
  });
  if (!site.hasWebsite) return result("needs_review", "website_unreachable", `The website ${site.domain} could not be read. Check the company's website address.`);
  if (!named) return result("needs_review", "company_not_confirmed", `The website ${site.domain} does not name ${person.company ?? "the company"}. Check that this is the right website.`);
  if (!found?.email) return result("not_found", "no_address", "No address for this person was found on the company's website.");
  const email = found.email.toLowerCase(), discovery = { method: found.method ?? found.source ?? "unknown", pattern: found.pattern };
  if (!/^[^\s@]+@[a-z0-9.-]+$/.test(email) || email.length > 254 || !at(site.domain, email)) return result("unknown", "address_outside_company", "The address found does not belong to the company's domain, so it was not kept.", { discovery });
  const person_ = attribution(email, person), kept = { candidate: email, discovery, attribution: person_ };
  if (!acceptsMail) return result("unknown", "no_mail_server", "The company's domain did not show a mail server when it was checked. The address is not confirmed.", kept);
  // "Verified" needs all of it: the company's own website, naming the company, publishing an address made of this person's full name.
  if (found.verified && found.source === "scrape") {
    if (person_ === "full_name") return result("verified", "published_on_company_website", "This address, with the person's full name, is published on the company's own website.", kept);
    return result("candidate", "published_partial_name", "This address is published on the company's website, but it does not contain the person's full name. Someone else may own it.", kept);
  }
  if (site.catchAll) return result("catch_all", "catch_all_domain", "The company's mail server accepts every address, so this one cannot be confirmed.", kept);
  return result("candidate", "pattern_guess", "This address is a guess from the company's usual pattern. Nothing shows that it exists or who owns it.", kept);
}
