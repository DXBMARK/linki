import { companyDomain, LEGAL, words } from "./evidence.ts";
import type { Page, SiteReader } from "./site.ts";

// From a company's name to its website, without a directory or a search service: Linki tries the few addresses the name suggests
// and accepts one only when the website itself names the company and its country. Anything less is left for a person to decide.

export const RESOLVER = "name-resolver 2";
export interface Tried { domain: string; result: "no_website" | "parked" | "other_company" | "other_place" | "match" }
export interface Resolved { status: "found" | "ambiguous" | "not_found"; domain: string | null; url: string | null; tried: Tried[]; checked_at: string }

const FORM = new Set(["ltd", "limited", "llc", "llp", "plc", "inc", "corp", "corporation", "gmbh", "ag", "sa", "bv", "pjsc", "psc", "fze", "fzco", "fzc", "dmcc", "co", "the"]);
interface Place { endings: string[]; signs: RegExp }
const UK: Place = { endings: ["co.uk", "com", "uk"], signs: /united kingdom|\bengland\b|\bscotland\b|\bwales\b|\blondon\b|\+44\b|\buk\b|company (?:number|no)\b|registered in england/i };
const UAE: Place = { endings: ["ae", "com"], signs: /united arab emirates|\bdubai\b|abu dhabi|sharjah|\+971\b|\buae\b/i };
/** Where a contact lives is a hint about which endings to try and what the website should mention. */
export const placeOf = (location: string | null | undefined): "uk" | "uae" | null =>
  /emirates|dubai|abu dhabi|sharjah|\buae\b/i.test(location ?? "") ? "uae" : /united kingdom|england|scotland|wales|london|\buk\b/i.test(location ?? "") ? "uk" : null;
const PARKED = /domain (?:name )?(?:is|may be) for sale|buy this domain|this domain is parked|parked (?:free|domain)|domain has expired|hugedomains|sedoparking|website coming soon|default web ?site page/i;

/** The addresses a name suggests, most likely first. */
export function suggestDomains(company: string, place: "uk" | "uae" | null): string[] {
  const all = words(company).filter(w => !FORM.has(w)), core = all.filter(w => !LEGAL.has(w));
  // "Meridian Park International Property" is often just meridianpark: the first two words are tried as well.
  const labels = [...new Set([all.join(""), core.join(""), all.length > 2 ? all.slice(0, 2).join("") : "", all.join("-")])].filter(l => l.length >= 3 && l.length <= 40);
  const endings = place === "uae" ? UAE.endings : place === "uk" ? UK.endings : ["com", "co.uk"];
  return [...new Set(labels.flatMap(l => endings.map(e => `${l}.${e}`)))].filter(d => companyDomain(d) === d).slice(0, 9);
}
/** The website calls itself by this name: in its title, its own description of the organisation, or its copyright line. */
export function callsItself(page: Page, company: string): boolean {
  const core = words(company).filter(w => !LEGAL.has(w)), wanted = core.length ? core : words(company);
  if (!wanted.length) return false;
  const legal = page.blocks.filter(b => b.length < 400 && /©|copyright|registered (?:in|office)|trading (?:as|name)|\b(?:ltd|limited|llp|llc|plc)\b/i.test(b)).slice(0, 40);
  return [page.title, ...page.site, ...legal].some(line => { const w = words(line).filter(x => !core.length || !LEGAL.has(x)); return w.some((_, i) => wanted.every((x, k) => w[i + k] === x)); });
}

export async function resolveCompany(company: string | null, location: string | null, w: { reader: SiteReader; publicWebsite: (domain: string) => Promise<boolean>; now?: () => Date }): Promise<Resolved> {
  const place = placeOf(location), tried: Tried[] = [], matches = new Map<string, string>();
  const checked_at = (w.now?.() ?? new Date()).toISOString();
  const check = async (domain: string): Promise<Tried["result"]> => {
    if (!await w.publicWebsite(domain)) return "no_website";
    const home = await w.reader.home(domain);
    if (!home) return "no_website";
    const said = home.page.blocks.join(" \n ").slice(0, 200_000);
    if (companyDomain(home.domain) !== home.domain || (PARKED.test(`${home.page.title} ${said}`) && said.length < 5_000)) return "parked";
    if (!callsItself(home.page, company!)) return "other_company";
    const signs = place === "uae" ? UAE.signs : place === "uk" ? UK.signs : null;
    if (signs && !signs.test(`${home.page.title} ${said}`) && !(place === "uk" && home.domain.endsWith(".uk")) && !(place === "uae" && home.domain.endsWith(".ae"))) return "other_place";
    matches.set(home.domain, home.page.url);
    return "match";
  };
  const open = company ? suggestDomains(company, place) : [];
  // Three at a time: quick, and never more than one request to a website at once.
  for (let i = 0; i < open.length; i += 3) tried.push(...await Promise.all(open.slice(i, i + 3).map(async domain => ({ domain, result: await check(domain) }))));
  // Without a country, or with a name of one common word, a match may still be a namesake.
  const sure = place !== null && words(company ?? "").filter(x => !LEGAL.has(x)).join("").length >= 6;
  const [only] = matches;
  if (matches.size === 1 && sure) return { status: "found", domain: only[0], url: only[1], tried, checked_at };
  return { status: matches.size || tried.some(t => t.result === "other_place") ? "ambiguous" : "not_found", domain: null, url: null, tried, checked_at };
}
