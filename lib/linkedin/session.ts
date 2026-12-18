import type { Browser, BrowserContext, Page } from "playwright";
import { launchLinkedinBrowser } from "@/lib/linkedin/browser-launch";
import { getDb } from "@/lib/db";
import { encryptSecret, decryptSecret } from "@/lib/crypto";
import { trustedLoginPage } from "@/lib/linkedin/login-policy";


let browser: Browser | null = null;
let browserLaunch: Promise<Browser> | null = null;
const contexts: Map<string, BrowserContext> = new Map();

const HEADLESS = process.env.HEADLESS !== "false";

/** Keep the browser context settings minimal; use the browser defaults. */
function contextOptions(storageState?: object) {
  return {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    storageState: storageState as any,
    viewport: { width: 1920, height: 1080 },
    locale: "en-US",
  };
}

async function getBrowser(headless = HEADLESS): Promise<Browser> {
  if (browser?.isConnected()) return browser;
  if (!browserLaunch) {
    browserLaunch = (async () => {
      if (browser) {
        try { await browser.close(); } catch { /* already gone */ }
        browser = null;
      }
      browser = await launchLinkedinBrowser(headless);
      return browser;
    })().finally(() => { browserLaunch = null; });
  }
  return browserLaunch;
}

const contextStarts = new Map<string, Promise<BrowserContext>>();
async function getOrCreateContext(accountId: string): Promise<BrowserContext> {
  const existing = contexts.get(accountId);
  if (existing) return existing;
  let pending = contextStarts.get(accountId);
  if (!pending) {
    pending = createContext(accountId).finally(() => { contextStarts.delete(accountId); });
    contextStarts.set(accountId, pending);
  }
  return pending;
}
async function createContext(accountId: string): Promise<BrowserContext> {
  const db = getDb();
  const account = db.prepare("SELECT * FROM accounts WHERE id = ?").get(accountId) as
    | { cookies_json: string | null; email: string }
    | undefined;

  if (!account) throw new Error(`Account ${accountId} not found`);

  if (!contexts.has(accountId)) {
    const b = await getBrowser();

    let storageState: object | undefined;
    if (account.cookies_json) {
      try {
        storageState = JSON.parse(decryptSecret(account.cookies_json)!);
      } catch {
        // Invalid storage state — will need re-auth
      }
    }

    const ctx = await b.newContext(contextOptions(storageState));

    // Auto-evict from map when context closes for any reason (crash, session expiry, etc.)
    ctx.on("close", () => { if (contexts.get(accountId) === ctx) contexts.delete(accountId); });

    contexts.set(accountId, ctx);
  }

  return contexts.get(accountId)!;
}

/** Returns the BrowserContext for an account (for API calls via ctx.request) */
export async function getSessionContext(accountId: string): Promise<BrowserContext> {
  try {
    return await getOrCreateContext(accountId);
  } catch {
    // First attempt failed — evict and retry once with a fresh context
    contexts.delete(accountId);
    return getOrCreateContext(accountId);
  }
}

// B6 (Jul 2026 CPU-spike incident): closing a Playwright page doesn't mean the
// underlying Chromium renderer OS process has actually exited — under CPU
// contention on the 2-vCPU prod box, teardown was observed lagging 60-90s
// behind page.close(). If the runner loop (or a concurrent MCP/API call)
// opens its next page immediately after, two renderer processes end up alive
// at once, which is enough to peg both cores and starve sibling containers'
// healthchecks (NocoDB/Chatwoot flapping). Fix: serialize ALL page opens
// app-wide through one queue, and hold the queue for a teardown buffer after
// each page.close() before letting the next one through. PAGE_MAX_HOLD_MS is
// a safety valve so a caller that forgets to close its page can't wedge the
// whole app's browser access forever.
const PAGE_TEARDOWN_GAP_MS = 3000;
const PAGE_MAX_HOLD_MS = 120_000;
let pageQueueTail: Promise<void> = Promise.resolve();

/** Returns a new Page from the account's browser context */
export async function getSessionPage(accountId: string): Promise<Page> {
  let releaseTurn!: () => void;
  const myTurn = new Promise<void>(r => { releaseTurn = r; });
  const previousTail = pageQueueTail;
  pageQueueTail = myTurn;
  await previousTail;

  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    releaseTurn();
  };
  const safetyTimer = setTimeout(release, PAGE_MAX_HOLD_MS);

  let page: Page;
  try {
    const ctx = await getOrCreateContext(accountId);
    try {
      page = await ctx.newPage();
    } catch {
      // B2: context was dead — CLOSE it before recreating so its underlying
      // browser process isn't left orphaned, then retry once with a fresh one.
      try { await ctx.close(); } catch { /* already gone */ }
      contexts.delete(accountId);
      const freshCtx = await getOrCreateContext(accountId);
      page = await freshCtx.newPage();
    }
  } catch (err) {
    clearTimeout(safetyTimer);
    release();
    throw err;
  }

  const originalClose = page.close.bind(page);
  page.close = (async (options?: Parameters<Page["close"]>[0]) => {
    try {
      return await originalClose(options);
    } finally {
      clearTimeout(safetyTimer);
      setTimeout(release, PAGE_TEARDOWN_GAP_MS);
    }
  }) as Page["close"];

  return page;
}

export async function saveSessionState(accountId: string): Promise<void> {
  const ctx = contexts.get(accountId);
  if (!ctx) return;
  const db = getDb();
  const state = await ctx.storageState();
  db.prepare("UPDATE accounts SET cookies_json = ?, is_authenticated = 1 WHERE id = ?").run(
    encryptSecret(JSON.stringify(state)),
    accountId
  );
}

export async function closeSession(accountId: string): Promise<void> {
  const ctx = contexts.get(accountId);
  if (ctx) {
    await ctx.close();
    contexts.delete(accountId);
  }
}

/**
 * B4: flag an account as logged out / needing re-auth. Clears is_authenticated
 * so the runner stops working a dead session (no more 30s-timeout fail-loop),
 * and drops the live context. The user re-authenticates from Settings.
 */
export async function markNeedsReauth(accountId: string): Promise<void> {
  const db = getDb();
  db.prepare("UPDATE accounts SET is_authenticated = 0 WHERE id = ?").run(accountId);
  try { await closeSession(accountId); } catch { /* ignore */ }
  console.warn(`[session] account ${accountId} flagged needs-reauth (session logged out)`);
}

/**
 * Opens a visible browser, navigates to LinkedIn login, and waits for the user
 * to complete login manually. Returns when the user reaches /feed.
 * Saves the full storage state to DB and marks account as authenticated.
 */
export async function authenticateAccount(accountId: string): Promise<void> {
  const db = getDb();
  const account = db.prepare("SELECT * FROM accounts WHERE id = ?").get(accountId) as
    | { email: string }
    | undefined;
  if (!account) throw new Error(`Account ${accountId} not found`);

  // Close any existing context for this account — start fresh
  await closeSession(accountId);

  // Always launch a VISIBLE browser for manual login
  const visibleBrowser = await launchLinkedinBrowser(false);

  try {
    const ctx = await visibleBrowser.newContext({
      viewport: { width: 1440, height: 900 },
      locale: "en-US",
    });

    const page = await ctx.newPage();
    await page.goto("https://www.linkedin.com/login");

    // Pre-fill email to save the user a step
    try {
      await page.waitForSelector("input#username", { timeout: 5000 });
      await page.fill("input#username", account.email);
    } catch {
      // Input not found — page may have redirected already
    }

    // Wait up to 3 minutes for the user to complete login and reach /feed
    await page.waitForURL("**/feed/**", { timeout: 180_000 });

    // Save full storage state (cookies + localStorage) to DB
    const state = await ctx.storageState();
    db.prepare("UPDATE accounts SET cookies_json = ?, is_authenticated = 1 WHERE id = ?").run(
      encryptSecret(JSON.stringify(state)),
      accountId
    );

    await ctx.close();
  } finally {
    await visibleBrowser.close();
  }
}

// ─── Server-side headless login ───────────────────────────────────────────────
// Server-side authentication may require a user-controlled verification step.
// Stop if LinkedIn cannot complete that step.

export type LoginResult =
  | { status: "authenticated" }
  | { status: "challenge"; kind: "otp" | "app" | "captcha" | "unknown"; message: string }
  | { status: "error"; message: string };

type PendingLogin = { ctx: BrowserContext; page: Page; createdAt: number };
const pendingLogins: Map<string, PendingLogin> = new Map();
const PENDING_TTL_MS = 10 * 60_000;

// PIN/verification-code input. Named ids first, then type-based fallbacks for
// LinkedIn's React checkpoint pages (which use dynamic ids). Safe: the login
// page itself has no tel/one-time-code input to misfire on.
const PIN_SELECTOR =
  "input[name='pin'], #input__email_verification_pin, input[autocomplete='one-time-code']:visible, input[type='tel']:visible";

async function clearPendingLogin(accountId: string): Promise<void> {
  const p = pendingLogins.get(accountId);
  if (p) {
    pendingLogins.delete(accountId);
    try { await p.ctx.close(); } catch { /* already gone */ }
  }
}

function sweepPendingLogins(): void {
  const now = Date.now();
  for (const [id, p] of pendingLogins) {
    if (now - p.createdAt > PENDING_TTL_MS) void clearPendingLogin(id);
  }
}

// Expire abandoned verification contexts even if the user never starts another login.
setInterval(sweepPendingLogins, 30_000).unref();

/** Persist the session after successful user authentication without additional navigation. */
async function persistLogin(accountId: string, ctx: BrowserContext): Promise<void> {
  const db = getDb();
  const state = await ctx.storageState();
  db.prepare("UPDATE accounts SET cookies_json = ?, is_authenticated = 1 WHERE id = ?").run(
    encryptSecret(JSON.stringify(state)),
    accountId
  );
  // Drop any stale runtime context so the runner reloads the fresh cookies.
  await closeSession(accountId);
}

/**
 * Inspect the page after a login/verify submit and classify the outcome.
 * LinkedIn varies its challenge per attempt — email/SMS code OR device (app)
 * approval. Only report an observed challenge; an unidentified checkpoint
 * is not proof of a device-approval request.
 */
async function classifyLoginState(page: Page): Promise<LoginResult> {
  const start = Date.now();
  const deadline = start + 20_000;
  while (Date.now() < deadline) {
    const state = trustedLoginPage(page.url());
    if (state === "untrusted") {
      console.log("[login] outcome=untrusted_page");
      return { status: "error", message: "Unexpected authentication page. Check your account directly with LinkedIn." };
    }
    if (state === "authenticated") {
      console.log("[login] outcome=authenticated_page_observed");
      return { status: "authenticated" };
    }

    // Email/SMS PIN entry
    const pin = page.locator(PIN_SELECTOR).first();
    if (state === "checkpoint" && (await pin.count()) > 0 && (await pin.isVisible().catch(() => false))) {
      console.log("[login] outcome=code_challenge");
      return {
        status: "challenge",
        kind: "otp",
        message: "LinkedIn sent you a verification code (email or SMS). Enter it below.",
      };
    }

    if (state === "checkpoint") {
      // CAPTCHA (Arkose / FunCaptcha) — cannot be solved headlessly
      const cap = page.locator("iframe[src*='arkoselabs'], iframe[title*='captcha'], #captcha-internal");
      if ((await cap.count().catch(() => 0)) > 0) {
        console.log("[login] outcome=captcha_challenge");
        return {
          status: "challenge",
          kind: "captcha",
          message: "LinkedIn requires a CAPTCHA. Complete verification directly with LinkedIn; this flow cannot proceed.",
        };
      }
    }

    // Wrong credentials
    const wrongPw = await page
      .getByText(/that.?s not the right password|please enter a valid|couldn.?t find a linkedin account/i)
      .count()
      .catch(() => 0);
    if (wrongPw > 0) {
      console.log("[login] outcome=credentials_rejected");
      return { status: "error", message: "LinkedIn rejected the email or password." };
    }

    await page.waitForTimeout(800);
  }

  const finalState = trustedLoginPage(page.url());
  if (finalState === "checkpoint") {
    console.log("[login] outcome=unconfirmed_checkpoint");
    return { status: "error", message: "LinkedIn requested an unidentified security verification. Complete it directly with LinkedIn. No automatic retry was sent." };
  }
  if (finalState === "untrusted") {
    console.log("[login] outcome=untrusted_page");
    return { status: "error", message: "Unexpected authentication page. Check your account directly with LinkedIn." };
  }
  console.log("[login] outcome=observation_timeout");
  return { status: "error", message: "LinkedIn did not confirm authentication within the observation window. Check your account directly with LinkedIn. No automatic retry was sent." };
}

export async function startHeadlessLogin(
  accountId: string,
  email: string,
  password: string
): Promise<LoginResult> {
  let ctx: BrowserContext | undefined;
  let retained = false;
  let phase = "setup";
  try {
    sweepPendingLogins();
    await clearPendingLogin(accountId);
    phase = "browser";
    const b = await getBrowser(true);
    phase = "context";
    ctx = await b.newContext(contextOptions());
    const page = await ctx.newPage();
    phase = "navigation";
    await page.goto("https://www.linkedin.com/login", { waitUntil: "domcontentloaded", timeout: 30_000 });
    // LinkedIn's React login page uses dynamic ids — target by type+visibility
    // (old #username/#password kept as a fallback for the legacy layout).
    phase = "form";
    if (trustedLoginPage(page.url()) !== "other") {
      console.log("[login] outcome=unexpected_initial_page");
      return { status: "error", message: "Unexpected sign-in page. Check your account directly with LinkedIn." };
    }
    const emailInput = page.locator("input#username, input[type='email']:visible").first();
    await emailInput.waitFor({ state: "visible", timeout: 20_000 });
    if (trustedLoginPage(page.url()) !== "other") return { status: "error", message: "Sign-in page changed unexpectedly." };
    await emailInput.fill(email);
    const passwordInput = page.locator("input#password, input[type='password']:visible").first();
    if (trustedLoginPage(page.url()) !== "other") return { status: "error", message: "Sign-in page changed unexpectedly." };
    await passwordInput.fill(password);
    phase = "submission";
    if (trustedLoginPage(page.url()) !== "other") return { status: "error", message: "Sign-in page changed unexpectedly." };
    await Promise.all([
      page.waitForLoadState("domcontentloaded").catch(() => {}),
      passwordInput.press("Enter"),
    ]);

    phase = "observation";
    const result = await classifyLoginState(page);
    console.log(`[login] result=${result.status}`);
    if (result.status === "authenticated") {
      phase = "persistence";
      await persistLogin(accountId, ctx);
      return result;
    }
    if (result.status === "challenge" && result.kind !== "captcha") {
      pendingLogins.set(accountId, { ctx, page, createdAt: Date.now() });
      retained = true;
      return result;
    }
    return result;
  } catch {
    console.log(`[login] outcome=operation_failed phase=${phase}`);
    return { status: "error", message: "Authentication stopped during " + phase + ". Check your account directly with LinkedIn. No automatic retry was sent." };
  } finally {
    if (!retained) await ctx?.close().catch(() => {});
  }
}

export async function submitLoginChallenge(accountId: string, code: string): Promise<LoginResult> {
  const p = pendingLogins.get(accountId);
  if (!p) return { status: "error", message: "No login in progress (it may have timed out — start again)." };

  const { ctx, page } = p;
  p.createdAt = Date.now();
  try {
    if (trustedLoginPage(page.url()) !== "checkpoint") {
      await clearPendingLogin(accountId);
      return { status: "error", message: "No trusted verification page." };
    }
    const pin = page.locator(PIN_SELECTOR).first();
    await pin.waitFor({ state: "visible", timeout: 15_000 });
    await pin.fill(code);
    await Promise.all([
      page.waitForLoadState("domcontentloaded").catch(() => {}),
      pin.press("Enter"),
    ]);

    const result = await classifyLoginState(page);
    console.log(`[login] verify account=${accountId} -> ${result.status}${"kind" in result ? "/" + result.kind : ""}`);
    if (result.status === "authenticated") {
      await persistLogin(accountId, ctx);
      await clearPendingLogin(accountId);
      return result;
    }
    if (result.status === "challenge" && result.kind !== "captcha") {
      p.createdAt = Date.now(); // keep the session alive for another step
      return result;
    }
    await clearPendingLogin(accountId);
    return result.status === "error"
      ? result
      : { status: "error", message: "Code rejected or login failed." };
  } catch {
    await clearPendingLogin(accountId);
    return { status: "error", message: "Authentication did not complete." };
  }
}

/**
 * Wait for a device/app-approval challenge to clear. Called after the user
 * approves the sign-in in their LinkedIn mobile app — the checkpoint page then
 * auto-advances to the feed. Never submit a security approval on behalf of
 * the user. If still pending, returns the challenge.
 */
export async function awaitLoginApproval(accountId: string): Promise<LoginResult> {
  const p = pendingLogins.get(accountId);
  if (!p) return { status: "error", message: "No login in progress (it may have timed out — start again)." };

  const { ctx, page } = p;
  p.createdAt = Date.now();
  try {
    await page.waitForURL(url => trustedLoginPage(url) === "authenticated", { timeout: 50_000 }).catch(() => {});

    const result = await classifyLoginState(page);
    console.log(`[login] await account=${accountId} -> ${result.status}${"kind" in result ? "/" + result.kind : ""}`);
    if (result.status === "authenticated") {
      await persistLogin(accountId, ctx);
      await clearPendingLogin(accountId);
      return result;
    }
    if (result.status === "challenge" && result.kind !== "captcha") {
      p.createdAt = Date.now();
      return result;
    }
    await clearPendingLogin(accountId);
    return result;
  } catch {
    await clearPendingLogin(accountId);
    return { status: "error", message: "Authentication did not complete." };
  }
}

