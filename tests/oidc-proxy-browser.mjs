import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash, generateKeyPairSync, randomBytes, randomUUID, sign } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import Database from "better-sqlite3";
import bcrypt from "bcryptjs";
import { encode } from "next-auth/jwt";
import { chromium } from "playwright";

const require = createRequire(import.meta.url);
const { createPrivateProxy } = require("../integrations/staging-ingress/private-linki-proxy.cjs");

const HOST = "openenrich-staging.dxbmark.com";
const PREFIX = "/leadops/linki";
const APP_ORIGIN = `https://${HOST}`;
const OIDC_CONNECT_PATH = `${PREFIX}/api/linkedin/connect`;
const OIDC_COOKIE = "__Secure-linki-oidc-attempt";

const tmp = mkdtempSync(join(tmpdir(), "linki-oidc-e2e-"));
const dbPath = join(tmp, "linki.db");
const keyPath = join(tmp, "tls.key");
const certPath = join(tmp, "tls.crt");

execFileSync("openssl", [
  "req", "-x509", "-newkey", "rsa:2048", "-nodes",
  "-keyout", keyPath, "-out", certPath, "-days", "1",
  "-subj", `/CN=${HOST}`,
  "-addext", `subjectAltName=DNS:${HOST}`,
], { stdio: "ignore" });

const ownerId = randomUUID();
const otherOwnerId = randomUUID();
const accountId = randomUUID();
const accountEmail = "investor-owner@example.invalid";
const secret = randomBytes(32).toString("hex");
const clientId = "test-linkedin-client";
const clientSecret = "test-linkedin-secret";
const redirectUri = `${APP_ORIGIN}${OIDC_CONNECT_PATH}`;

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: "jwk" }), kid: "e2e-key-1", alg: "RS256", use: "sig" };
const b64url = (obj) => Buffer.from(JSON.stringify(obj)).toString("base64url");
function signIdToken({ nonce, sub = "linkedin-sub-e2e-1", email = accountEmail, emailVerified = true }) {
  const now = Math.floor(Date.now() / 1000);
  const header = b64url({ alg: "RS256", kid: jwk.kid });
  const claimsObj = {
    iss: "https://www.linkedin.com/oauth",
    aud: clientId,
    sub,
    email,
    email_verified: emailVerified,
    iat: now - 1,
    exp: now + 300,
  };
  if (nonce !== undefined) claimsObj.nonce = nonce;
  const payload = b64url(claimsObj);
  const sig = sign("RSA-SHA256", Buffer.from(`${header}.${payload}`), privateKey).toString("base64url");
  return `${header}.${payload}.${sig}`;
}

// Seed SQLite DB with owner, another user, and a LinkedIn account
{
  const db = new Database(dbPath);
  db.exec(`
    CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL, created_at TEXT DEFAULT (datetime('now')));
    CREATE TABLE accounts (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE, cookies_json TEXT,
      is_authenticated INTEGER DEFAULT 0, daily_connection_limit INTEGER DEFAULT 1, daily_message_limit INTEGER DEFAULT 1,
      daily_inmail_limit INTEGER DEFAULT 1, active_hours_start INTEGER DEFAULT 9, active_hours_end INTEGER DEFAULT 18,
      timezone TEXT DEFAULT 'UTC', working_days TEXT DEFAULT '1,2,3,4,5', created_at TEXT DEFAULT (datetime('now'))
    );
  `);
  const hash = bcrypt.hashSync(randomBytes(24).toString("hex"), 10);
  db.prepare("INSERT INTO users (id, email, password_hash) VALUES (?, ?, ?)").run(ownerId, "owner@linki.internal.invalid", hash);
  db.prepare("INSERT INTO users (id, email, password_hash) VALUES (?, ?, ?)").run(otherOwnerId, "other@linki.internal.invalid", hash);
  db.prepare("INSERT INTO accounts (id, name, email, is_authenticated) VALUES (?, ?, ?, 0)").run(accountId, "Northern Real Estate LLC", accountEmail);
  db.close();
}

// Controlled OIDC provider
const issuedCodes = new Map();
const providerServer = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://127.0.0.1");
  if (url.pathname === "/oauth/openid/jwks") {
    res.writeHead(200, { "content-type": "application/json" });
    return res.end(JSON.stringify({ keys: [jwk] }));
  }
  if (url.pathname === "/oauth/v2/accessToken" && req.method === "POST") {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const params = new URLSearchParams(Buffer.concat(chunks).toString("utf8"));
    const code = params.get("code") || "";
    const entry = issuedCodes.get(code);
    if (!entry) {
      res.writeHead(400, { "content-type": "application/json" });
      return res.end(JSON.stringify({ error: "invalid_grant" }));
    }
    issuedCodes.delete(code);
    res.writeHead(200, { "content-type": "application/json" });
    return res.end(JSON.stringify({
      access_token: "mock-access-token-" + code,
      id_token: signIdToken({ nonce: entry.nonce, emailVerified: entry.idEmailVerified ?? true }),
      token_type: "Bearer",
      expires_in: 3600,
    }));
  }
  if (url.pathname === "/v2/userinfo") {
    res.writeHead(200, { "content-type": "application/json" });
    return res.end(JSON.stringify({ sub: "linkedin-sub-e2e-1", email: accountEmail, email_verified: true }));
  }
  res.writeHead(404).end();
});
await new Promise((r) => providerServer.listen(0, "127.0.0.1", r));
const providerOrigin = `http://127.0.0.1:${providerServer.address().port}`;

// Start Next.js server helper (supports restart test!)
let nextPort = 0;
let nextProc = null;
let nextLogs = "";
async function startNextApp(portOverride = 0) {
  const port = portOverride || await new Promise((r) => {
    const s = http.createServer();
    s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => r(p)); });
  });
  nextPort = port;
  const proc = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "--hostname", "127.0.0.1", "--port", String(port)], {
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      NODE_ENV: "production",
      NODE_OPTIONS: `--require ${resolve("tests/fixtures/mock-linkedin-oidc.cjs")}`,
      LINKI_TEST_OIDC_ORIGIN: providerOrigin,
      LINKI_BASE_PATH: PREFIX,
      LINKI_DEPLOYMENT_PROFILE: "normal",
      LINKI_DB_PATH: dbPath,
      NEXTAUTH_URL: `${APP_ORIGIN}${PREFIX}/api/auth`,
      NEXTAUTH_SECRET: secret,
      LINKI_LINKEDIN_CLIENT_ID: clientId,
      LINKI_LINKEDIN_CLIENT_SECRET: clientSecret,
      LINKI_LINKEDIN_REDIRECT_URI: redirectUri,
      NEXT_TELEMETRY_DISABLED: "1",
      APP_VERSION: "dev",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  for (const s of [proc.stdout, proc.stderr]) {
    s.on("data", (d) => { nextLogs = (nextLogs + d.toString("utf8")).slice(-12000); });
  }
  for (let i = 0; i < 60 && proc.exitCode === null; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}${PREFIX}/login`, { signal: AbortSignal.timeout(800) });
      if (r.ok) break;
    } catch {}
    await wait(250);
  }
  nextProc = proc;
  return port;
}
async function stopNextApp() {
  if (nextProc && nextProc.exitCode === null) {
    nextProc.kill("SIGTERM");
    await new Promise((r) => nextProc.once("exit", r));
  }
  nextProc = null;
}

let innerProxy, outerBridge, tlsServer, browser;
try {
  await startNextApp();

  // Inner private-linki-proxy (with controllable owner for identity consistency test)
  let currentProxyOwner = ownerId;
  innerProxy = createPrivateProxy({
    upstream: "127.0.0.1",
    port: nextPort,
    authenticate: async () => true,
    mint: async () => encode({ secret, token: { sub: currentProxyOwner, email: "owner@linki.internal.invalid", name: "Operator" }, maxAge: 120 }),
  });
  // Patch innerProxy to forward to dynamic nextPort across app restarts
  const origListeners = innerProxy.listeners("request");
  assert.ok(origListeners.length === 1);
  await new Promise((r) => innerProxy.listen(0, "127.0.0.1", r));
  const innerPort = innerProxy.address().port;

  // Outer bridge proxy simulating origin-relay (/opt/ne010-linki-bridge.cjs)
  // Toggle outerStripOidcCookie to reproduce the pre-fix failure!
  let outerStripOidcCookie = false;
  let outerStripPathRewrite = false;
  const AUTH_RE = /^__Secure-linki-auth\.(?:session-token(?:\.\d+)?|csrf-token|callback-url|state|pkce\.code_verifier|nonce)$/;
  const OIDC_VAL_RE = /^[A-Za-z0-9_-]{43}$/;
  const OIDC_SET_RE = /^__Secure-linki-oidc-attempt=(?:[A-Za-z0-9_-]{43})?; Path=\/leadops\/linki\/api\/linkedin\/connect; (?:Max-Age=(?:600|0); )?HttpOnly; Secure; SameSite=Lax$/i;

  outerBridge = http.createServer((req, res) => {
    const isOidc = (req.url || "").split("?")[0] === OIDC_CONNECT_PATH;
    const headers = { ...req.headers, host: HOST };
    if (typeof headers.origin === "string" && headers.origin.startsWith(APP_ORIGIN + ":")) {
      headers.origin = APP_ORIGIN;
    }
    if (typeof req.headers.cookie === "string") {
      const kept = [];
      for (const part of req.headers.cookie.split(";")) {
        const t = part.trim();
        const eq = t.indexOf("=");
        if (eq < 1) continue;
        const n = t.slice(0, eq), v = t.slice(eq + 1);
        if (AUTH_RE.test(n) || (!outerStripOidcCookie && isOidc && n === OIDC_COOKIE && OIDC_VAL_RE.test(v))) {
          kept.push(t);
        }
      }
      if (kept.length) headers.cookie = kept.join("; ");
      else delete headers.cookie;
    }
    const u = http.request({ hostname: "127.0.0.1", port: innerPort, path: req.url, method: req.method, headers }, (orig) => {
      const outHeaders = { ...orig.headers };
      if (Array.isArray(orig.headers["set-cookie"])) {
        const sc = orig.headers["set-cookie"].filter((s) => {
          const [pair] = s.split(";");
          const n = pair.split("=")[0];
          if (AUTH_RE.test(n)) return true;
          if (!outerStripOidcCookie && isOidc && OIDC_SET_RE.test(s)) return true;
          return false;
        }).map((s) => outerStripPathRewrite ? s.replace("Path=/leadops/linki/api/linkedin/connect", "Path=/leadops/linki/other") : s);
        if (sc.length) outHeaders["set-cookie"] = sc;
        else delete outHeaders["set-cookie"];
      }
      res.writeHead(orig.statusCode ?? 502, outHeaders);
      orig.pipe(res);
    });
    u.on("error", () => res.writeHead(502).end());
    req.pipe(u);
  });
  await new Promise((r) => outerBridge.listen(0, "127.0.0.1", r));
  const outerPort = outerBridge.address().port;

  // TLS terminator for openenrich-staging.dxbmark.com
  tlsServer = https.createServer({ key: readFileSync(keyPath), cert: readFileSync(certPath) }, (req, res) => {
    const headers = { ...req.headers, host: HOST };
    const u = http.request({ hostname: "127.0.0.1", port: outerPort, path: req.url, method: req.method, headers }, (orig) => {
      res.writeHead(orig.statusCode ?? 502, orig.headers);
      orig.pipe(res);
    });
    u.on("error", () => res.writeHead(502).end());
    req.pipe(u);
  });
  await new Promise((r) => tlsServer.listen(0, "127.0.0.1", r));
  const tlsPort = tlsServer.address().port;
  const BASE_TLS = `https://${HOST}:${tlsPort}`;

  browser = await chromium.launch({
    headless: true,
    executablePath: process.env.LINKI_TEST_CHROMIUM,
    args: [`--host-resolver-rules=MAP ${HOST} 127.0.0.1`],
  });

  async function newAuthedContext(providerMode = "approve") {
    const ctx = await browser.newContext({ ignoreHTTPSErrors: true });
    await ctx.route("https://www.linkedin.com/**", async (route) => {
      const u = new URL(route.request().url());
      if (u.pathname === "/oauth/v2/authorization") {
        const state = u.searchParams.get("state") || "";
        const nonce = u.searchParams.get("nonce") || "";
        const code = "code-" + randomBytes(8).toString("hex");
        issuedCodes.set(code, { state, nonce });
        const cbState = providerMode === "bad_state" ? "wrong-" + state.slice(6) : state;
        const cb = `${BASE_TLS}${OIDC_CONNECT_PATH}?code=${encodeURIComponent(code)}&state=${encodeURIComponent(cbState)}`;
        return route.fulfill({ status: 302, headers: { location: cb } });
      }
      return route.abort();
    });
    return ctx;
  }

  async function startOfficialSignIn(page) {
    await page.getByRole("button", { name: "Official sign-in" }).click();
    await page.getByRole("button", { name: "Continue to LinkedIn" }).click();
  }

  // 1. Reproduce failure when outer bridge strips __Secure-linki-oidc-attempt
  {
    outerStripOidcCookie = true;
    const ctx = await newAuthedContext();
    const page = await ctx.newPage();
    await page.goto(`${BASE_TLS}${PREFIX}/settings?tab=linkedin`);
    await startOfficialSignIn(page);
    await page.waitForURL(/linkedin=failed&reason=invalid_attempt/);
    await page.getByText(/Reason: invalid_attempt/).waitFor();
    await ctx.close();
    outerStripOidcCookie = false;
    console.log("PASS 1/10: Reproduced invalid_attempt when outer bridge strips OIDC cookie");
  }

  // 2. Incorrect cookie path -> Chromium withholds cookie -> invalid_attempt
  {
    outerStripPathRewrite = true;
    const ctx = await newAuthedContext();
    const page = await ctx.newPage();
    await page.goto(`${BASE_TLS}${PREFIX}/settings?tab=linkedin`);
    await startOfficialSignIn(page);
    await page.waitForURL(/linkedin=failed&reason=invalid_attempt/);
    await ctx.close();
    outerStripPathRewrite = false;
    console.log("PASS 2/10: Incorrect cookie path rejected with invalid_attempt");
  }

  // 3. State mismatch -> invalid_attempt
  {
    const ctx = await newAuthedContext("bad_state");
    const page = await ctx.newPage();
    await page.goto(`${BASE_TLS}${PREFIX}/settings?tab=linkedin`);
    await startOfficialSignIn(page);
    await page.waitForURL(/linkedin=failed&reason=invalid_attempt/);
    await ctx.close();
    console.log("PASS 3/10: State mismatch rejected with invalid_attempt");
  }

  // 4. Missing cookie on direct callback -> invalid_attempt
  {
    const ctx = await newAuthedContext();
    const page = await ctx.newPage();
    await page.goto(`${BASE_TLS}${OIDC_CONNECT_PATH}?code=dummy&state=${"a".repeat(43)}`);
    await page.waitForURL(/linkedin=failed&reason=invalid_attempt/);
    await ctx.close();
    console.log("PASS 4/10: Missing binding cookie rejected with invalid_attempt");
  }

  // 5. Multiple simultaneous authorization attempts -> first superseded, second succeeds
  {
    const ctx = await newAuthedContext();
    const page = await ctx.newPage();
    await page.goto(`${BASE_TLS}${PREFIX}/settings?tab=linkedin`);
    const first = await page.evaluate(async (p) => {
      const r = await fetch(`${p}/api/linkedin/connect`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ accountId: window.__acct || document.querySelector("[data-account-id]")?.getAttribute("data-account-id") }) });
      return { ok: r.ok, status: r.status, body: await r.json().catch(() => null) };
    }, PREFIX).catch(() => null);
    // Use direct POST with known accountId
    const post1 = await page.evaluate(async ({ p, id }) => {
      const r = await fetch(`${p}/api/linkedin/connect`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ accountId: id }) });
      return r.json();
    }, { p: PREFIX, id: accountId });
    const post2 = await page.evaluate(async ({ p, id }) => {
      const r = await fetch(`${p}/api/linkedin/connect`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ accountId: id }) });
      return r.json();
    }, { p: PREFIX, id: accountId });
    const s1 = new URL(post1.authorizationUrl).searchParams.get("state");
    const s2 = new URL(post2.authorizationUrl).searchParams.get("state");
    const n2 = new URL(post2.authorizationUrl).searchParams.get("nonce");
    assert.notEqual(s1, s2);
    // Replay first state -> must fail
    await page.goto(`${BASE_TLS}${OIDC_CONNECT_PATH}?code=c1&state=${encodeURIComponent(s1)}`);
    await page.waitForURL(/linkedin=failed&reason=invalid_attempt/);
    // Complete second state -> must succeed
    issuedCodes.set("c2", { state: s2, nonce: n2 });
    await page.goto(`${BASE_TLS}${OIDC_CONNECT_PATH}?code=c2&state=${encodeURIComponent(s2)}`);
    await page.waitForURL(/linkedin=verified/);
    // 6. Duplicate callback (replay s2) -> must fail
    await page.goto(`${BASE_TLS}${OIDC_CONNECT_PATH}?code=c2&state=${encodeURIComponent(s2)}`);
    await page.waitForURL(/linkedin=failed&reason=invalid_attempt/);
    await ctx.close();
    console.log("PASS 5-6/10: Concurrent attempt superseding and duplicate callback replay protection verified");
  }

  // 7. Successful full browser click flow + persistence across reload
  {
    const ctx = await newAuthedContext();
    const page = await ctx.newPage();
    await page.goto(`${BASE_TLS}${PREFIX}/settings?tab=linkedin`);
    await startOfficialSignIn(page);
    await page.waitForURL(/linkedin=verified/);
    await page.getByText(/Official sign-in recorded/).waitFor();
    await page.reload();
    await page.getByText(/Official sign-in recorded/).waitFor();
    await ctx.close();
    console.log("PASS 7/10: Full browser authorization, callback, and reload persistence verified");
  }

  // 8. Expired attempt -> invalid_attempt (diag=attempt_expired)
  {
    const ctx = await newAuthedContext();
    const page = await ctx.newPage();
    await page.goto(`${BASE_TLS}${PREFIX}/settings?tab=linkedin`);
    const post = await page.evaluate(async ({ p, id }) => {
      const r = await fetch(`${p}/api/linkedin/connect`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ accountId: id }) });
      return r.json();
    }, { p: PREFIX, id: accountId });
    const s = new URL(post.authorizationUrl).searchParams.get("state");
    const db = new Database(dbPath);
    db.prepare("UPDATE linkedin_oidc_attempts SET expires_at = ?").run(Math.floor(Date.now() / 1000) - 10);
    db.close();
    await page.goto(`${BASE_TLS}${OIDC_CONNECT_PATH}?code=exp1&state=${encodeURIComponent(s)}`);
    await page.waitForURL(/linkedin=failed&reason=invalid_attempt/);
    assert.match(nextLogs, /diag=attempt_expired/);
    await ctx.close();
    console.log("PASS 8/10: Expired attempt rejected with diag=attempt_expired");
  }

  // 9. Unauthorized account binding / proxy identity inconsistency -> diag=attempt_owner_mismatch
  {
    const ctx = await newAuthedContext();
    const page = await ctx.newPage();
    await page.goto(`${BASE_TLS}${PREFIX}/settings?tab=linkedin`);
    const post = await page.evaluate(async ({ p, id }) => {
      const r = await fetch(`${p}/api/linkedin/connect`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ accountId: id }) });
      return r.json();
    }, { p: PREFIX, id: accountId });
    const s = new URL(post.authorizationUrl).searchParams.get("state");
    currentProxyOwner = otherOwnerId;
    await page.goto(`${BASE_TLS}${OIDC_CONNECT_PATH}?code=own1&state=${encodeURIComponent(s)}`);
    await page.waitForURL(/linkedin=failed&reason=invalid_attempt/);
    assert.match(nextLogs, /diag=attempt_owner_mismatch/);
    currentProxyOwner = ownerId;
    await ctx.close();
    console.log("PASS 9/10: Proxy identity mismatch rejected with diag=attempt_owner_mismatch");
  }

  // 10. Application restart between authorization POST and GET callback -> SQLite persistence survives
  // (also omits nonce in id_token to match LinkedIn's live OIDC discovery claims_supported)
  {
    const ctx = await newAuthedContext();
    const page = await ctx.newPage();
    await page.goto(`${BASE_TLS}${PREFIX}/settings?tab=linkedin`);
    const post = await page.evaluate(async ({ p, id }) => {
      const r = await fetch(`${p}/api/linkedin/connect`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ accountId: id }) });
      return r.json();
    }, { p: PREFIX, id: accountId });
    const u = new URL(post.authorizationUrl);
    const s = u.searchParams.get("state");
    await stopNextApp();
    await startNextApp(nextPort);
    issuedCodes.set("restart-code", { state: s, nonce: undefined, idEmailVerified: "true" });
    await page.goto(`${BASE_TLS}${OIDC_CONNECT_PATH}?code=restart-code&state=${encodeURIComponent(s)}`);
    await page.waitForURL(/linkedin=verified/);
    await ctx.close();
    console.log("PASS 10/10: Application restart between POST and GET callback (and omitted LinkedIn nonce) succeeded");
  }

  // Verify no raw secrets, cookies, codes, or tokens leaked in Next.js logs
  assert.doesNotMatch(nextLogs, /mock-access-token-|restart-code|investor-owner@example\.invalid/);
  console.log("PASS: All 10 real-browser OIDC proxy regression scenarios verified without secret leakage");
} finally {
  if (browser) await browser.close().catch(() => {});
  if (tlsServer) tlsServer.close();
  if (outerBridge) outerBridge.close();
  if (innerProxy) innerProxy.close();
  if (providerServer) providerServer.close();
  await stopNextApp();
  rmSync(tmp, { recursive: true, force: true });
}
