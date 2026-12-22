import type { Page } from "playwright";

export interface LinkedInStats {
  connections: number;
  pending: number;
  profile_views: number;
}

export function parseObservedStat(value: string | undefined, pattern: RegExp): number {
  const digits = value?.trim().match(pattern)?.[1];
  if (!digits || !/^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(digits)) throw new Error("LinkedIn statistic not observed");
  const number = Number(digits.replace(/,/g, ""));
  if (!Number.isSafeInteger(number) || number < 0) throw new Error("LinkedIn statistic not observed");
  return number;
}

const CONNECTIONS = /^(\d[\d,]*) connections?$/i;
// LinkedIn shows "People 8"; older layouts showed "People (8)".
export const PENDING = /^People\s*\(?(\d[\d,]*)\)?$/i;
const PROFILE_VIEWS = /^(\d[\d,]*)\s+Profile viewers\b/i;

/** Open a page and read one counter, waiting for it to render instead of guessing a delay. */
async function readStat(page: Page, name: string, url: string, selector: string, pattern: RegExp): Promise<number> {
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30000 });
  const deadline = Date.now() + 20_000;
  let text: string | undefined;
  while (!text && Date.now() < deadline) {
    await page.waitForTimeout(500);
    // A redirect can replace the page while it is being read; the next round reads the new one.
    text = await page.evaluate(({ selector, source }) => {
      const wanted = new RegExp(source, "i");
      return [...document.querySelectorAll(selector)]
        .map(el => ((el as HTMLElement).innerText ?? "").trim())
        .find(t => t.length < 100 && wanted.test(t));
    }, { selector, source: pattern.source }).catch(() => undefined);
  }
  if (!text) {
    const at = new URL(page.url());
    console.error(`[stats] ${name} not observed at ${at.host}${at.pathname}`);
  }
  return parseObservedStat(text, pattern);
}

export async function scrapeLinkedInStats(page: Page): Promise<LinkedInStats> {
  const connections = await readStat(page, "connections", "https://www.linkedin.com/mynetwork/invite-connect/connections/", "h1,h2,h3,span,p", CONNECTIONS);
  const pending = await readStat(page, "pending", "https://www.linkedin.com/mynetwork/invitation-manager/sent/", "button,a,span,h1,h2,h3", PENDING);
  const profile_views = await readStat(page, "profile views", "https://www.linkedin.com/analytics/profile-views/", "*", PROFILE_VIEWS);
  return { connections, pending, profile_views };
}
