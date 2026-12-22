/**
 * Sales Navigator list scraper using the internal Sales API.
 * Uses Playwright's browser context request (inherits browser TLS fingerprint).
 *
 * Response format discovery (from capture scripts):
 * - ctx.request returns normalized JSON: { data: { metadata: { totalDisplayCount: "106" } }, included: [...] }
 * - Profiles are in `included` filtered by entityUrn containing "salesProfile"
 * - Browser-intercepted first page returns flat: { elements: [...], paging: { total } }
 * - Query format: parentheses/commas unencoded, colons in URN encoded as %3A
 *
 * IMPORTANT — vanityName is gone from salesApiPeopleSearch (dropped by LinkedIn ~March 2026):
 * The list API no longer returns vanityName. To get the real /in/ URL we call
 * salesApiProfiles per batch of 25 after scraping, using flagshipProfileUrl.
 * See docs/linkedin-api-learnings.md for the full investigation.
 */
import type { BrowserContext, Page, Response } from "playwright";

export interface ScrapedProfile {
  salesNavUrn: string;
  salesNavUrl: string;
  linkedinUrl: string | null;  // regular /in/ URL
  fullName: string | null;
  firstName: string | null;
  lastName: string | null;
  title: string | null;
  company: string | null;
  location: string | null;
  degree: number | null;
  // Extended fields
  objectUrn: string | null;       // urn:li:member:XXXX — stable LinkedIn member ID
  summary: string | null;         // About / bio text
  openLink: boolean;              // can message without connecting
  companyIndustry: string | null;
  companyLocation: string | null; // company HQ location
  tenureMonths: number | null;    // months in current role
  spotlightBadges: string | null; // JSON array of badge displayValues
}

interface SalesProfile {
  entityUrn: string;
  objectUrn?: string;
  firstName?: string;
  lastName?: string;
  fullName?: string;
  vanityName?: string;
  geoRegion?: string;
  degree?: number;
  summary?: string;
  openLink?: boolean;
  premium?: boolean;
  pendingInvitation?: boolean;
  currentPositions?: Array<{
    title?: string;
    companyName?: string;
    companyUrn?: string;
    current?: boolean;
    description?: string;
    startedOn?: { year?: number; month?: number };
    tenureAtPosition?: { numYears?: number; numMonths?: number };
    tenureAtCompany?: { numYears?: number; numMonths?: number };
    companyUrnResolutionResult?: {
      name?: string;
      industry?: string;
      location?: string;
      entityUrn?: string;
    };
  }>;
  leadAssociatedAccount?: { name?: string } | null;
  spotlightBadges?: Array<{ displayValue?: string; id?: string }>;
}

// Flat response intercepted from browser
interface FlatResponse {
  elements?: SalesProfile[];
  paging?: { total: number; count: number; start: number };
}

// salesApiProfiles single-profile response
interface ProfileDetailResponse {
  entityUrn?: string;
  flagshipProfileUrl?: string;
  fullName?: string;
}

function extractListId(url: string): string | null {
  const match = url.match(/\/sales\/lists\/people\/(\d+)/);
  return match ? match[1] : null;
}

function extractSavedSearchId(url: string): string | null {
  const match = url.match(/[?&]savedSearchId=(\d+)/);
  return match ? match[1] : null;
}

function urnToSalesNavUrl(urn: string): string {
  const match = urn.match(/\(([^)]+)\)/);
  if (!match) return "";
  return `https://www.linkedin.com/sales/lead/${match[1]}`;
}

/**
 * Parse profileId, authType, authToken out of a salesProfile URN.
 * urn:li:fs_salesProfile:(ACwAAEIY-4YB25mKP6R5AKfkFjhO9isSbvsVlag,NAME_SEARCH,22wq)
 */
function parseUrn(entityUrn: string): { profileId: string; authType: string; authToken: string } | null {
  const match = entityUrn.match(/\(([^,]+),([^,]+),([^)]+)\)/);
  if (!match) return null;
  return { profileId: match[1], authType: match[2], authToken: match[3] };
}

function profileToResult(el: SalesProfile, linkedinUrl: string | null): ScrapedProfile {
  const currentPos = el.currentPositions?.find((p) => p.current) ?? el.currentPositions?.[0];
  const company = currentPos?.companyUrnResolutionResult ?? null;

  // Tenure in months at current position
  let tenureMonths: number | null = null;
  const t = currentPos?.tenureAtPosition;
  if (t) tenureMonths = (t.numYears ?? 0) * 12 + (t.numMonths ?? 0);

  // Spotlight badge labels as a compact JSON array e.g. ["Changed jobs", "Mentioned in news"]
  const badges = (el.spotlightBadges ?? [])
    .map((b) => b.displayValue)
    .filter(Boolean) as string[];

  return {
    salesNavUrn: el.entityUrn,
    salesNavUrl: urnToSalesNavUrl(el.entityUrn),
    linkedinUrl,
    fullName: el.fullName ?? null,
    firstName: el.firstName ?? null,
    lastName: el.lastName ?? null,
    title: currentPos?.title ?? null,
    company: el.leadAssociatedAccount?.name ?? company?.name ?? currentPos?.companyName ?? null,
    location: el.geoRegion ?? null,
    degree: el.degree ?? null,
    objectUrn: el.objectUrn ?? null,
    summary: el.summary ?? null,
    openLink: el.openLink ?? false,
    companyIndustry: company?.industry ?? null,
    companyLocation: company?.location ?? null,
    tenureMonths,
    spotlightBadges: badges.length > 0 ? JSON.stringify(badges) : null,
  };
}

/**
 * Enrich profiles with their real /in/ URL via salesApiProfiles (flagshipProfileUrl).
 *
 * Uses page.evaluate fetch with JSESSIONID csrf-token. On 429 (rate limit),
 * backs off for 30s and retries. Delay between calls: 2s normally, 30s after 429.
 *
 * For 100 profiles at 2s/call = ~3.5 minutes. Happens once at import time.
 */
async function enrichWithFlagshipUrls(
  page: Page,
  profiles: SalesProfile[],
  onProgress?: (p: ImportProgress) => void
): Promise<Map<string, string>> {
  const urlMap = new Map<string, string>(); // entityUrn → flagshipProfileUrl

  const cookies = await page.context().cookies("https://www.linkedin.com");
  const jsessionid = cookies.find(c => c.name === "JSESSIONID")?.value?.replace(/"/g, "") ?? "";
  if (!jsessionid) {
    console.log("[scraper] JSESSIONID not found — skipping flagshipProfileUrl enrichment");
    return urlMap;
  }

  let done = 0;
  for (const el of profiles) {
    const parts = parseUrn(el.entityUrn);
    if (!parts) continue;

    const { profileId, authType, authToken } = parts;
    const apiUrl = `https://www.linkedin.com/sales-api/salesApiProfiles/(profileId:${profileId},authType:${authType},authToken:${authToken})?decoration=%28entityUrn%2CflagshipProfileUrl%29`;

    let attempts = 0;
    while (attempts < 3) {
      const evaluatePromise = page.evaluate(async ({ url, csrfToken }: { url: string; csrfToken: string }) => {
        try {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 12000);
          const resp = await fetch(url, {
            credentials: "include",
            signal: controller.signal,
            headers: {
              "csrf-token": csrfToken,
              "x-restli-protocol-version": "2.0.0",
              "accept": "application/json",
            },
          });
          clearTimeout(timer);
          return { status: resp.status, body: await resp.text() };
        } catch (e: unknown) {
          return { status: -1, body: (e as Error).message };
        }
      }, { url: apiUrl, csrfToken: jsessionid });

      const timeoutPromise = new Promise<{ status: number; body: string }>((resolve) =>
        setTimeout(() => resolve({ status: -1, body: 'timeout' }), 15000)
      );
      const result = await Promise.race([evaluatePromise, timeoutPromise]);

      if (result.status === 200) {
        try {
          const data = JSON.parse(result.body) as ProfileDetailResponse;
          if (data.flagshipProfileUrl) {
            const normalized = data.flagshipProfileUrl.endsWith("/")
              ? data.flagshipProfileUrl
              : data.flagshipProfileUrl + "/";
            urlMap.set(el.entityUrn, normalized);
          }
        } catch { /* ignore parse errors */ }
        break;
      } else if (result.status === 429) {
        attempts++;
        console.log(`[scraper] 429 rate limit — waiting 30s before retry (attempt ${attempts}/3)`);
        await page.waitForTimeout(30000);
      } else {
        const reason = result.body === 'timeout' ? 'timeout' : result.status;
        console.log(`[scraper] enrichment ${reason} for ${el.fullName ?? el.entityUrn.substring(0, 30)} — skipping`);
        break;
      }
    }

    // 2s between calls — slow enough to stay under rate limits
    await page.waitForTimeout(2000);
    done++;
    console.log(`[scraper] flagship URLs: ${done}/${profiles.length} resolved`);
    onProgress?.({ phase: 'enriching', count: done, total: profiles.length });
  }

  console.log(`[scraper] enrichment done: ${urlMap.size}/${profiles.length} profiles resolved`);
  return urlMap;
}

/** The saved session no longer signs in: only this error may flag the account for reconnection. */
export const SESSION_ENDED = "LinkedIn session has ended — re-authentication needed";

const TOTAL_WAIT_MS = 60_000;
const SIGN_IN_GRACE_MS = 12_000;
const CHOOSER_GRACE_MS = 10_000;
const RELOAD_AFTER_MS = 15_000;

type Place = "sign-in" | "chooser" | "failed" | "sales" | "other";

export function salesNavPlace(input: string): Place {
  try {
    const url = new URL(input);
    if (url.protocol === "chrome-error:") return "failed";
    if (url.protocol !== "https:" || url.hostname !== "www.linkedin.com") return "other";
    if (/^\/(login|uas\/login|checkpoint|authwall|sales\/login)(\/|$)/.test(url.pathname)) return "sign-in";
    if (/^\/sales\/contract-chooser(\/|$)/.test(url.pathname)) return "chooser";
    return /^\/sales(\/|$)/.test(url.pathname) ? "sales" : "other";
  } catch { return "other"; }
}

/** Host and path only: query strings can carry account identifiers. */
function publicPath(input: string): string {
  try { const url = new URL(input); return url.host + url.pathname; } catch { return "unknown"; }
}

/**
 * Open a Sales Navigator page and wait for the search response it loads itself.
 *
 * A fresh session is first sent through /sales/login and /sales/contract-chooser, which forward
 * to the requested page on their own when the account has one contract. Those pages are steps on
 * the way, not proof of a dead session, so wait for the page to settle before judging it.
 */
export async function openSalesNavSearch<T>(page: Page, url: string, api: string): Promise<T> {
  const got: { data?: T } = {};
  let contracts = 0;
  let apiStatus = 0;
  let navError = "";
  const trail: string[] = [];
  const onResponse = async (response: Response) => {
    const request = response.request();
    if (request.isNavigationRequest() && request.frame() === page.mainFrame()) {
      trail.push(`${response.status()} ${publicPath(response.url())}`);
    } else if (!got.data && response.url().includes(api)) {
      apiStatus = response.status();
      if (apiStatus === 200) {
        try { got.data = await response.json() as T; } catch { /* page moved on before the body was read */ }
      }
    }
  };
  const open = async () => {
    navError = "";
    // A redirect made by the page itself interrupts goto; the loop below decides the outcome.
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30_000 }).catch((error: Error) => {
      navError = /net::[A-Z_]+/.exec(error.message)?.[0] ?? "navigation timeout";
      trail.push(navError);
    });
  };

  page.on("response", onResponse);
  try {
    const deadline = Date.now() + TOTAL_WAIT_MS;
    let place: Place = "other", since = Date.now(), reloaded = false, chosen = false;
    await open();
    since = Date.now();
    while (!got.data && Date.now() < deadline) {
      const now = salesNavPlace(page.url());
      if (now !== place) { place = now; since = Date.now(); }
      const settled = Date.now() - since;
      if (place === "sign-in" && settled > SIGN_IN_GRACE_MS) break;
      if (place === "chooser" && settled > CHOOSER_GRACE_MS && !chosen) {
        chosen = true;
        const options = page.locator("main button:visible, main a[href]:visible");
        contracts = await options.count().catch(() => 0);
        trail.push(`contract options=${contracts}`);
        if (contracts === 1) await options.first().click({ timeout: 5_000 }).catch(() => {});
      }
      if (!reloaded && (place === "failed" || settled > RELOAD_AFTER_MS)) {
        // One more visit: the session cookies set by the redirects are now in place.
        reloaded = true;
        await page.waitForTimeout(3_000);
        if (got.data) break;
        await open();
        since = Date.now();
        continue;
      }
      if (reloaded && apiStatus && apiStatus !== 200 && settled > 5_000) break;
      if (reloaded && (place === "failed" || (place === "chooser" && settled > CHOOSER_GRACE_MS))) break;
      await page.waitForTimeout(500);
    }
    if (got.data) return got.data;

    if (place === "sign-in") throw new Error(SESSION_ENDED);
    // LinkedIn sends a page back to itself while it discards a session it no longer accepts.
    if (place === "failed" && navError === "net::ERR_TOO_MANY_REDIRECTS") throw new Error(SESSION_ENDED);
    if (place === "failed") throw new Error(`LinkedIn page did not load (${navError || "network error"}). The saved session was kept.`);
    if (place === "chooser") throw new Error(contracts > 1
      ? `LinkedIn asks to choose between ${contracts} Sales Navigator contracts. The saved session was kept.`
      : "LinkedIn did not open a Sales Navigator contract for this account. The saved session was kept.");
    if (apiStatus && apiStatus !== 200) throw new Error(`Sales Navigator refused the list (HTTP ${apiStatus}). The saved session was kept.`);
    throw new Error("Sales Navigator opened but did not return the list. The saved session was kept.");
  } catch (error) {
    console.error(`[scraper] ${api} not received. Path: ${trail.filter((step, i) => step !== trail[i - 1]).slice(-12).join(" > ")} > at ${publicPath(page.url())}`);
    throw error;
  } finally {
    page.off("response", onResponse);
  }
}

export interface ImportProgress {
  phase: 'scraping' | 'enriching' | 'visiting';
  page?: number;
  totalPages?: number;
  count: number;
  total: number;
}

export interface ScrapeOptions {
  /** 1-based page to begin this window at (for batched imports). Default 1. */
  startPage?: number;
  /** Max pages to fetch in THIS window, starting at startPage. Default 50. */
  maxPages?: number;
  onProgress?: (p: ImportProgress) => void;
  /** Polled between pages; return true to stop early (cancel / deleted list). */
  isCanceled?: () => boolean | Promise<boolean>;
  /**
   * Called after every page with just the NEW profiles from that page and its
   * 1-based page number. Lets the caller persist incrementally so a crash / deploy
   * mid-scrape loses at most one page instead of the whole in-memory window.
   */
  onPage?: (profiles: ScrapedProfile[], pageNum: number) => void | Promise<void>;
}

export interface WindowedScrapeResult {
  profiles: ScrapedProfile[];
  /** Last page actually fetched in this window. */
  lastPage: number;
  /** Total profiles available in the whole search. */
  knownTotal: number;
  /** True if this window reached the end of the search (nothing left to batch). */
  exhausted: boolean;
}

export async function scrapeNavigatorList(
  ctx: BrowserContext,
  salesNavUrl: string,
  opts: ScrapeOptions = {}
): Promise<WindowedScrapeResult> {
  const { startPage = 1, maxPages = 50, onProgress, isCanceled } = opts;
  const listId = extractListId(salesNavUrl);
  if (!listId) throw new Error(`Invalid Sales Navigator URL: ${salesNavUrl}`);

  const allElements: SalesProfile[] = [];
  const seen = new Set<string>();
  const PAGE_SIZE = 25;
  const buildUrl = (n: number) =>
    `https://www.linkedin.com/sales/lists/people/${listId}?${n > 1 ? `page=${n}&` : ""}sortCriteria=CREATED_TIME&sortOrder=DESCENDING`;

  const page = await ctx.newPage();
  let knownTotal = 0;
  const load = (n: number) => openSalesNavSearch<FlatResponse>(page, buildUrl(n), "salesApiPeopleSearch");

  // First page of the window
  const firstData = await load(startPage).catch(async (error: unknown) => {
    await page.close().catch(() => {});
    throw error;
  });

  knownTotal = firstData.paging?.total ?? 0;
  const firstNew: SalesProfile[] = [];
  for (const el of firstData.elements ?? []) {
    if (!el.entityUrn || seen.has(el.entityUrn)) continue;
    seen.add(el.entityUrn);
    allElements.push(el);
    firstNew.push(el);
  }
  console.log(`[scraper] page ${startPage}: ${allElements.length} elements, total=${knownTotal}`);

  const totalPages = Math.ceil(knownTotal / PAGE_SIZE);
  const endPage = Math.min(totalPages, startPage + maxPages - 1);
  let lastPage = startPage;
  onProgress?.({ phase: 'scraping', page: startPage, totalPages: endPage, count: allElements.length, total: knownTotal });
  await opts.onPage?.(firstNew.map(el => profileToResult(el, null)), startPage);

  for (let pageNum = startPage + 1; pageNum <= endPage; pageNum++) {
    if (isCanceled && (await isCanceled())) break;
    const delayMs = 60000 + Math.random() * 60000;
    console.log(`[scraper] waiting ${Math.round(delayMs / 1000)}s before page ${pageNum}...`);
    await page.waitForTimeout(delayMs);
    if (isCanceled && (await isCanceled())) break;

    let pageData = await load(pageNum).catch(() => null);
    if (!pageData || (pageData.elements?.length ?? 0) === 0) {
      console.log(`[scraper] page ${pageNum} empty on first try — retrying`);
      pageData = await load(pageNum).catch(() => null);
    }
    const pageNew: SalesProfile[] = [];
    if (pageData) {
      for (const el of pageData.elements ?? []) {
        if (!el.entityUrn || seen.has(el.entityUrn)) continue;
        seen.add(el.entityUrn);
        allElements.push(el);
        pageNew.push(el);
      }
    }
    lastPage = pageNum;
    console.log(`[scraper] page ${pageNum}/${endPage}: ${allElements.length} (total ${knownTotal})`);
    onProgress?.({ phase: 'scraping', page: pageNum, totalPages: endPage, count: allElements.length, total: knownTotal });
    await opts.onPage?.(pageNew.map(el => profileToResult(el, null)), pageNum);
  }

  await page.close();
  return {
    profiles: allElements.map(el => profileToResult(el, null)),
    lastPage,
    knownTotal,
    exhausted: lastPage >= totalPages,
  };
}

export async function scrapeSavedSearch(
  ctx: BrowserContext,
  savedSearchUrl: string,
  opts: ScrapeOptions = {}
): Promise<WindowedScrapeResult> {
  const { startPage = 1, maxPages = 50, onProgress, isCanceled } = opts;
  const savedSearchId = extractSavedSearchId(savedSearchUrl);
  if (!savedSearchId) throw new Error(`Invalid Sales Navigator saved search URL: ${savedSearchUrl}`);

  const allElements: SalesProfile[] = [];
  const seen = new Set<string>();
  const PAGE_SIZE = 25;
  const buildUrl = (n: number) =>
    `https://www.linkedin.com/sales/search/people?savedSearchId=${savedSearchId}${n > 1 ? `&page=${n}` : ""}`;

  const page = await ctx.newPage();
  let knownTotal = 0;

  const load = (n: number) => openSalesNavSearch<FlatResponse>(page, buildUrl(n), "salesApiLeadSearch");

  // First page of the window
  const firstData = await load(startPage).catch(async (error: unknown) => {
    await page.close().catch(() => {});
    throw error;
  });

  knownTotal = firstData.paging?.total ?? 0;
  const firstNew: SalesProfile[] = [];
  for (const el of firstData.elements ?? []) {
    if (!el.entityUrn || seen.has(el.entityUrn)) continue;
    seen.add(el.entityUrn);
    allElements.push(el);
    firstNew.push(el);
  }
  console.log(`[scraper:saved-search] page ${startPage}: ${allElements.length} elements, total=${knownTotal}`);

  const totalPages = Math.ceil(knownTotal / PAGE_SIZE);
  const endPage = Math.min(totalPages, startPage + maxPages - 1);
  let lastPage = startPage;
  onProgress?.({ phase: 'scraping', page: startPage, totalPages: endPage, count: allElements.length, total: knownTotal });
  await opts.onPage?.(firstNew.map(el => profileToResult(el, null)), startPage);

  for (let pageNum = startPage + 1; pageNum <= endPage; pageNum++) {
    if (isCanceled && (await isCanceled())) break;
    const delayMs = 60000 + Math.random() * 60000;
    console.log(`[scraper:saved-search] waiting ${Math.round(delayMs / 1000)}s before page ${pageNum}...`);
    await page.waitForTimeout(delayMs);
    if (isCanceled && (await isCanceled())) break;

    let pageData = await load(pageNum).catch(() => null);
    if (!pageData || (pageData.elements?.length ?? 0) === 0) {
      console.log(`[scraper:saved-search] page ${pageNum} empty on first try — retrying`);
      pageData = await load(pageNum).catch(() => null);
    }
    const pageNew: SalesProfile[] = [];
    if (pageData) {
      for (const el of pageData.elements ?? []) {
        if (!el.entityUrn || seen.has(el.entityUrn)) continue;
        seen.add(el.entityUrn);
        allElements.push(el);
        pageNew.push(el);
      }
    }
    lastPage = pageNum;
    console.log(`[scraper:saved-search] page ${pageNum}/${endPage}: ${allElements.length} (total ${knownTotal})`);
    onProgress?.({ phase: 'scraping', page: pageNum, totalPages: endPage, count: allElements.length, total: knownTotal });
    await opts.onPage?.(pageNew.map(el => profileToResult(el, null)), pageNum);
  }

  await page.close();
  return {
    profiles: allElements.map(el => profileToResult(el, null)),
    lastPage,
    knownTotal,
    exhausted: lastPage >= totalPages,
  };
}

/**
 * Dispatcher — accepts either a lead list URL or a saved search URL.
 * Callers don't need to know which type they're dealing with.
 */
export async function scrapeNavigatorUrl(
  ctx: BrowserContext,
  url: string,
  opts: ScrapeOptions = {}
): Promise<WindowedScrapeResult> {
  if (extractSavedSearchId(url)) {
    return scrapeSavedSearch(ctx, url, opts);
  }
  if (extractListId(url)) {
    return scrapeNavigatorList(ctx, url, opts);
  }
  throw new Error(`Unrecognized Sales Navigator URL. Expected a list URL (/sales/lists/people/...) or saved search URL (?savedSearchId=...)`);
}
