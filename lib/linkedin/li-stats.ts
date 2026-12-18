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

export async function scrapeLinkedInStats(page: Page): Promise<LinkedInStats> {
  // ── Connections ───────────────────────────────────────────
  await page.goto("https://www.linkedin.com/mynetwork/invite-connect/connections/", {
    waitUntil: "domcontentloaded",
    timeout: 30000,
  });
  await page.waitForTimeout(2500);

  const connectionsTexts = await page.evaluate(() =>
    [...document.querySelectorAll("h1,h2,h3,span,p")]
      .map(el => ((el as HTMLElement).innerText ?? "").trim())
      .filter(t => /\d.*connection/i.test(t))
  );
  const connections = parseObservedStat(connectionsTexts.find(t => /^(\d[\d,]*) connections?$/i.test(t)), /^(\d[\d,]*) connections?$/i);

  // ── Pending sent ──────────────────────────────────────────
  await page.goto("https://www.linkedin.com/mynetwork/invitation-manager/sent/", {
    waitUntil: "domcontentloaded",
    timeout: 30000,
  });
  await page.waitForTimeout(2500);

  const pendingTexts = await page.evaluate(() =>
    [...document.querySelectorAll("button,a,span,h1,h2,h3")]
      .map(el => ((el as HTMLElement).innerText ?? "").trim())
      .filter(t => /People\s*\(\d+\)/i.test(t))
  );
  const pending = parseObservedStat(pendingTexts.find(t => /^People\s*\(\d[\d,]*\)$/i.test(t)), /^People\s*\((\d[\d,]*)\)$/i);

  // ── Profile views ─────────────────────────────────────────
  await page.goto("https://www.linkedin.com/analytics/profile-views/", {
    waitUntil: "domcontentloaded",
    timeout: 30000,
  });
  await page.waitForTimeout(3000);

  const profileViewsTexts = await page.evaluate(() =>
    [...document.querySelectorAll("*")]
      .map(el => ((el as HTMLElement).innerText ?? "").trim())
      .filter(t => /Profile viewers/i.test(t) && t.length < 100)
  );
  // The block looks like "185\n\nProfile viewers\n\n30% previous week"
  const pvBlock = profileViewsTexts.find(t => /^\d[\d,]*\s+Profile viewers\b/i.test(t));
  const profile_views = parseObservedStat(pvBlock, /^(\d[\d,]*)\s+Profile viewers\b/i);

  return { connections, pending, profile_views };
}
