import type { ScrapedProfile } from "@/lib/linkedin/scraper";

/** Most leads one browser import may hand over. */
export const BROWSER_IMPORT_MAX = 1000;
const LIST = /^https:\/\/www\.linkedin\.com\/sales\/lists\/people\/\d{5,25}(?:[?#]\S*)?$/;
const LEAD = /^https:\/\/www\.linkedin\.com\/sales\/lead\/[\w-]{3,100}(?:,[\w-]{1,100}){1,3}$/;

export interface BrowserImport { url: string; page: number; total: number; error: string | null; profiles: ScrapedProfile[] }

const count = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 0 && (value as number) <= 1_000_000;
const text = (value: unknown): value is string | null => value === null || (typeof value === "string" && value.length <= 500);

/** Checks what the browser extension read from a lead list. Null when any part of it is not a plain lead row. */
export function readBrowserImport(body: unknown): BrowserImport | null {
  if (!body || typeof body !== "object") return null;
  const { url, page, total, error = null, leads } = body as Record<string, unknown>;
  if (typeof url !== "string" || url.length > 1000 || !LIST.test(url) || !count(page) || !count(total) || !text(error)) return null;
  if (!Array.isArray(leads) || leads.length > BROWSER_IMPORT_MAX || (leads.length === 0 && !error)) return null;
  const profiles: ScrapedProfile[] = [];
  for (const lead of leads as unknown[]) {
    if (!lead || typeof lead !== "object") return null;
    const { url: leadUrl, name, title, company, location, degree } = lead as Record<string, unknown>;
    if (typeof leadUrl !== "string" || !LEAD.test(leadUrl) || typeof name !== "string" || !name.trim()) return null;
    if (!text(name) || !text(title) || !text(company) || !text(location)) return null;
    if (degree !== null && degree !== 1 && degree !== 2 && degree !== 3) return null;
    const [firstName, ...rest] = name.trim().split(/\s+/);
    profiles.push({
      salesNavUrn: "", salesNavUrl: leadUrl, linkedinUrl: null,
      fullName: name.trim(), firstName, lastName: rest.join(" ") || null,
      title, company, location, degree,
      // The list page does not show these; insertProfiles keeps what is already stored.
      objectUrn: null, summary: null, openLink: false, companyIndustry: null, companyLocation: null, tenureMonths: null, spotlightBadges: null,
    });
  }
  return { url, page, total, error, profiles };
}
