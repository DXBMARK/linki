import type { ScrapedProfile } from "@/lib/linkedin/scraper";

/** Sales Navigator shows 25 leads on a page; one batch is one page. */
export const PAGE_ROWS = 25;
const LIST = /^https:\/\/www\.linkedin\.com\/sales\/lists\/people\/(\d{5,25})\/?(?:[?#]\S*)?$/;
const LEAD = /^https:\/\/www\.linkedin\.com\/sales\/lead\/[\w-]{3,100}(?:,[\w-]{1,100}){1,3}$/;
const PROFILE = /^[\p{L}\p{N}_-]{3,100}$/u;

export interface BrowserBatch { page: number; total: number; profiles: ScrapedProfile[] }

const count = (value: unknown, max = 1_000_000): value is number => Number.isInteger(value) && (value as number) >= 0 && (value as number) <= max;
const text = (value: unknown): value is string | null => value === null || (typeof value === "string" && value.length <= 500);

/** The list's own link without paging or tracking parameters. Null for anything but a Sales Navigator lead list. */
export function leadListUrl(url: unknown): string | null {
  const id = typeof url === "string" && url.length <= 1000 ? LIST.exec(url.trim())?.[1] : undefined;
  return id ? `https://www.linkedin.com/sales/lists/people/${id}` : null;
}
/** What the extension says about itself. Null when it says nothing usable. */
export const extensionVersion = (value: unknown): string | null => (typeof value === "string" && /^\d{1,4}(?:\.\d{1,5}){1,3}$/.test(value) ? value : null);
/** The name in linkedin.com/in/<name>, as the extension read it. */
export function profileName(value: unknown): string | null {
  return typeof value === "string" && PROFILE.test(value) ? value.toLowerCase() : null;
}
/** Identifies a lead across lists and visits: the rest of its link changes, this part does not. */
export const leadKey = (salesNavUrl: string): string => salesNavUrl.slice(0, salesNavUrl.indexOf(",") + 1);

/** Checks one page of a lead list. Null when any part of it is not a plain lead row. */
export function readBrowserBatch(body: unknown): BrowserBatch | null {
  if (!body || typeof body !== "object") return null;
  const { page, total, leads } = body as Record<string, unknown>;
  if (!count(page, 1000) || page < 1 || !count(total) || !Array.isArray(leads) || leads.length > PAGE_ROWS) return null;
  const profiles: ScrapedProfile[] = [];
  for (const lead of leads as unknown[]) {
    if (!lead || typeof lead !== "object") return null;
    const { url, name, title, company, location, degree } = lead as Record<string, unknown>;
    if (typeof url !== "string" || !LEAD.test(url) || typeof name !== "string" || !name.trim()) return null;
    if (!text(name) || !text(title) || !text(company) || !text(location)) return null;
    if (degree !== null && degree !== 1 && degree !== 2 && degree !== 3) return null;
    const [firstName, ...rest] = name.trim().split(/\s+/);
    profiles.push({
      salesNavUrn: "", salesNavUrl: url, linkedinUrl: null,
      fullName: name.trim(), firstName, lastName: rest.join(" ") || null,
      title, company, location, degree,
      // The list page does not show these; insertProfiles keeps what is already stored.
      objectUrn: null, summary: null, openLink: false, companyIndustry: null, companyLocation: null, tenureMonths: null, spotlightBadges: null,
    });
  }
  return { page, total, profiles };
}
