import { createHash, createPublicKey, randomBytes, verify, type JsonWebKey } from "node:crypto";
import type Database from "better-sqlite3";

type DB = Database.Database;
export type OidcConfig = { clientId: string; clientSecret: string; redirectUri: string };
export type OidcAttempt = {
  account_id: string; email: string; nonce: string; client_id: string; redirect_uri: string;
};
type JsonObject = Record<string, unknown>;
const PROVIDER = "https://www.linkedin.com";
// The live discovery document advertises /oauth; Microsoft Learn also
// documents the root issuer. Trust only these two exact LinkedIn identifiers.
const ISSUERS = new Set([PROVIDER + "/oauth", PROVIDER]);
const AUTHORIZATION = PROVIDER + "/oauth/v2/authorization";
const TOKEN = PROVIDER + "/oauth/v2/accessToken";
const JWKS = PROVIDER + "/oauth/openid/jwks";
const USERINFO = "https://api.linkedin.com/v2/userinfo";
const TTL = 600;
const seconds = () => Math.floor(Date.now() / 1000);
const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const random = () => randomBytes(32).toString("base64url");
export const newOidcBrowserBinding = random;
const validBinding = (value: string) => /^[A-Za-z0-9_-]{43}$/.test(value);
const attemptKey = (state: string, binding: string) => digest(state + ":" + binding);
const normalizedEmail = (email: string) => email.trim().toLowerCase();
const FAILURE_REASONS = [
  "invalid_provider_payload", "invalid_id_token", "invalid_signature", "issuer_mismatch",
  "nonce_missing", "nonce_mismatch", "invalid_claims", "token_exchange", "token_payload",
  "unsupported_token_type", "jwks_request", "userinfo_request", "subject_mismatch",
  "email_missing", "email_unverified", "email_mismatch",
] as const;
type FailureReason = typeof FAILURE_REASONS[number];
class OidcFailure extends Error {
  readonly reason: FailureReason;
  constructor(reason: FailureReason) { super("LinkedIn authorization could not be verified"); this.reason = reason; }
}
const fail = (reason: FailureReason = "invalid_provider_payload"): never => { throw new OidcFailure(reason); };
export function oidcFailureReason(error: unknown): FailureReason | "unexpected_error" {
  return error instanceof OidcFailure && FAILURE_REASONS.includes(error.reason)
    ? error.reason : "unexpected_error";
}
function object(value: unknown): JsonObject {
  if (!value || typeof value !== "object" || Array.isArray(value)) return fail();
  return value as JsonObject;
}
function decode(part: string): JsonObject {
  if (!/^[A-Za-z0-9_-]+$/.test(part)) return fail();
  return object(JSON.parse(Buffer.from(part, "base64url").toString("utf8")));
}
export function verifyLinkedInIdToken(token: string, keys: unknown[], clientId: string, nonce: string, now = seconds()): { sub: string; exp: number; email?: unknown; email_verified?: unknown } {
  if (!token || token.length > 32_768) return fail("invalid_id_token");
  const parts = token.split(".");
  if (parts.length !== 3 || !/^[A-Za-z0-9_-]+$/.test(parts[2])) return fail("invalid_id_token");
  const header = decode(parts[0]);
  if (header.alg !== "RS256" || typeof header.kid !== "string" || !header.kid || header.crit !== undefined) return fail();
  const candidates = keys.map(object).filter(k => k.kid === header.kid && k.kty === "RSA" &&
    (k.alg === undefined || k.alg === "RS256") && (k.use === undefined || k.use === "sig") &&
    (k.key_ops === undefined || (Array.isArray(k.key_ops) && k.key_ops.includes("verify"))));
  if (candidates.length !== 1) return fail("invalid_signature");
  const publicKey = createPublicKey({ key: candidates[0] as JsonWebKey, format: "jwk" });
  if ((publicKey.asymmetricKeyDetails?.modulusLength ?? 0) < 2048 ||
      !verify("RSA-SHA256", Buffer.from(parts[0] + "." + parts[1]), publicKey, Buffer.from(parts[2], "base64url"))) return fail("invalid_signature");
  const claims = decode(parts[1]);
  const audience = claims.aud === clientId || (Array.isArray(claims.aud) && claims.aud.length === 1 && claims.aud[0] === clientId);
  if (typeof claims.iss !== "string" || !ISSUERS.has(claims.iss)) return fail("issuer_mismatch");
  if (!audience || (claims.azp !== undefined && claims.azp !== clientId) ||
      typeof claims.sub !== "string" || !claims.sub || claims.sub.length > 255 ||
      typeof claims.iat !== "number" || !Number.isSafeInteger(claims.iat) || claims.iat > now + 60 || claims.iat < now - TTL - 60 ||
      typeof claims.exp !== "number" || !Number.isSafeInteger(claims.exp) || claims.exp <= now || claims.exp <= claims.iat ||
      (claims.nbf !== undefined && (typeof claims.nbf !== "number" || !Number.isSafeInteger(claims.nbf) || claims.nbf > now))) return fail("invalid_claims");
  // LinkedIn's live OIDC discovery (claims_supported) omits nonce in Authorization Code
  // ID tokens. Require an exact match if present; reject any mismatch.
  if (claims.nonce !== undefined && claims.nonce !== nonce) return fail("nonce_mismatch");
  return { sub: claims.sub, exp: claims.exp, email: claims.email, email_verified: claims.email_verified };
}

async function jsonResponse(fetcher: typeof fetch, url: string, reason: FailureReason, init: RequestInit = {}, meta?: { status?: number }): Promise<JsonObject> {
  try { return await readJsonResponse(fetcher, url, init, meta); }
  catch { return fail(reason); }
}
async function readJsonResponse(fetcher: typeof fetch, url: string, init: RequestInit, meta?: { status?: number }): Promise<JsonObject> {
  const response = await fetcher(url, { ...init, redirect: "error", cache: "no-store", signal: AbortSignal.timeout(5_000) });
  if (meta) meta.status = response.status;
  if (!response.ok || !/^application\/json(?:\s*;|$)/i.test(response.headers.get("content-type") ?? "")) return fail();
  const reader = response.body?.getReader();
  if (!reader) return fail();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const result = await reader.read();
      if (result.done) break;
      length += result.value.byteLength;
      if (length > 262_144) return fail();
      chunks.push(result.value);
    }
  } finally { await reader.cancel().catch(() => {}); }
  return object(JSON.parse(Buffer.concat(chunks).toString("utf8")));
}
function summarizeKeysTypes(obj: JsonObject): string {
  return Object.keys(obj).sort().map(k => `${k}:${typeof obj[k]}`).join(",");
}
type EmailVerifiedClass = "absent" | "boolean_true" | "boolean_false" | "string_true" | "string_false" | "malformed";

function classifyEmailVerified(val: unknown): EmailVerifiedClass {
  if (val === undefined) return "absent";
  if (val === true) return "boolean_true";
  if (val === false) return "boolean_false";
  if (typeof val === "string") {
    if (val === "true") return "string_true";
    if (val === "false") return "string_false";
  }
  return "malformed";
}

function inspectEmailVerified(val: unknown): { type: string; val: string } {
  const cls = classifyEmailVerified(val);
  const valMap: Record<EmailVerifiedClass, string> = {
    absent: "undefined",
    boolean_true: "true",
    boolean_false: "false",
    string_true: "string_true",
    string_false: "string_false",
    malformed: "malformed",
  };
  return { type: typeof val, val: valMap[cls] };
}

/**
 * Claim-source policy for LinkedIn OIDC email verification:
 * - LinkedIn's live RS256 ID Token has been observed returning nonconforming
 *   string `email_verified` claims (e.g. `"true"`), while the authenticated
 *   `/v2/userinfo` endpoint returns strict Boolean `email_verified: true`.
 * - Never use generic truthiness coercion.
 * - Any email mismatch in either source fails closed (`email_mismatch`).
 * - Any explicit negative verification (`false` or `"false"`) in either source
 *   fails closed (`email_unverified`).
 * - Primary source: authenticated UserInfo (`sub`-matched) with matching email
 *   and strict Boolean `email_verified === true`.
 * - Fallback source: signed ID Token with matching email and strict Boolean
 *   `email_verified === true`, only when UserInfo omits `email_verified`.
 */
function verifyEmailClaims(
  profile: JsonObject,
  claims: { email?: unknown; email_verified?: unknown },
  expectedEmail: string,
): void {
  const sources = [profile, claims];
  for (const source of sources) {
    if (source.email !== undefined && (typeof source.email !== "string" || normalizedEmail(source.email) !== expectedEmail)) {
      return fail("email_mismatch");
    }
  }
  const uiEmailMatch = typeof profile.email === "string" && normalizedEmail(profile.email) === expectedEmail;
  const idEmailMatch = typeof claims.email === "string" && normalizedEmail(claims.email) === expectedEmail;
  if (!uiEmailMatch && !idEmailMatch) return fail("email_missing");

  const uiStatus = classifyEmailVerified(profile.email_verified);
  const idStatus = classifyEmailVerified(claims.email_verified);

  if (uiStatus === "boolean_false" || uiStatus === "string_false" || idStatus === "boolean_false" || idStatus === "string_false") {
    return fail("email_unverified");
  }
  if (uiEmailMatch && uiStatus === "boolean_true") return;
  if (idEmailMatch && idStatus === "boolean_true" && uiStatus === "absent") return;
  return fail("email_unverified");
}

export async function exchangeLinkedInCode(
  config: OidcConfig,
  code: string,
  expected: { nonce: string; email: string },
  fetcher = fetch,
  now?: number,
  debug?: (diag: Record<string, unknown>) => void,
) {
  const evalNow = now ?? seconds();
  const expectedEmail = normalizedEmail(expected.email);
  const diag: Record<string, unknown> = {};
  let firstError: unknown = null;
  const recordOrThrow = (err: unknown): void => {
    if (!debug) throw err;
    if (!firstError) firstError = err;
  };

  if (!code || code.length > 4096) return fail();

  const tokenMeta: { status?: number } = {};
  let tokens: JsonObject;
  try {
    tokens = await jsonResponse(fetcher, TOKEN, "token_exchange", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        redirect_uri: config.redirectUri,
        client_id: config.clientId,
        client_secret: config.clientSecret,
      }),
    }, tokenMeta);
    diag.token_http_status = tokenMeta.status ?? null;
    diag.token_keys_types = summarizeKeysTypes(tokens);
    diag.token_type_val = tokens.token_type === undefined
      ? "undefined"
      : (typeof tokens.token_type === "string" && tokens.token_type.toLowerCase() === "bearer" ? "bearer" : "other");
  } catch (err) {
    diag.token_http_status = tokenMeta.status ?? null;
    if (debug) debug(diag);
    throw err;
  }

  const hasIdToken = typeof tokens.id_token === "string";
  const hasAccessToken = typeof tokens.access_token === "string" && tokens.access_token.length > 0 && tokens.access_token.length <= 16_384;
  if (!hasIdToken || !hasAccessToken) recordOrThrow(new OidcFailure("token_payload"));
  // LinkedIn's documented token response omits token_type. Its documented
  // userinfo request uses Bearer. Reject an explicitly incompatible type.
  if (tokens.token_type !== undefined && (typeof tokens.token_type !== "string" || tokens.token_type.toLowerCase() !== "bearer")) {
    recordOrThrow(new OidcFailure("unsupported_token_type"));
  }

  const jwksMeta: { status?: number } = {};
  let jwksKeys: unknown[] | null = null;
  try {
    const jwks = await jsonResponse(fetcher, JWKS, "jwks_request", {}, jwksMeta);
    diag.jwks_http_status = jwksMeta.status ?? null;
    if (Array.isArray(jwks.keys)) {
      jwksKeys = jwks.keys;
      diag.jwks_keys_count = jwks.keys.length;
    } else {
      recordOrThrow(new OidcFailure("jwks_request"));
    }
  } catch (err) {
    diag.jwks_http_status = jwksMeta.status ?? null;
    recordOrThrow(err);
  }

  let verifiedClaims: { sub: string; exp: number; email?: unknown; email_verified?: unknown } | null = null;
  let rawClaims: JsonObject | null = null;
  if (hasIdToken && typeof tokens.id_token === "string") {
    if (debug) {
      const parts = tokens.id_token.split(".");
      if (parts.length === 3) {
        try {
          const hdr = decode(parts[0]);
          diag.jwt_alg = typeof hdr.alg === "string" ? hdr.alg : "invalid";
          diag.jwt_kid_present = typeof hdr.kid === "string" && hdr.kid.length > 0;
          rawClaims = decode(parts[1]);
          diag.iss_ok = typeof rawClaims.iss === "string" && ISSUERS.has(rawClaims.iss);
          diag.aud_ok = rawClaims.aud === config.clientId || (Array.isArray(rawClaims.aud) && rawClaims.aud.length === 1 && rawClaims.aud[0] === config.clientId);
          diag.azp_present = rawClaims.azp !== undefined;
          diag.sub_present = typeof rawClaims.sub === "string" && rawClaims.sub.length > 0;
          diag.iat_ok = typeof rawClaims.iat === "number" && Number.isSafeInteger(rawClaims.iat) && rawClaims.iat <= evalNow + 60 && rawClaims.iat >= evalNow - TTL - 60;
          diag.exp_ok = typeof rawClaims.exp === "number" && Number.isSafeInteger(rawClaims.exp) && rawClaims.exp > evalNow;
          diag.nbf_ok = rawClaims.nbf === undefined || (typeof rawClaims.nbf === "number" && Number.isSafeInteger(rawClaims.nbf) && rawClaims.nbf <= evalNow);
          diag.id_nonce_present = rawClaims.nonce !== undefined;
          diag.id_nonce_match = rawClaims.nonce === undefined ? null : rawClaims.nonce === expected.nonce;
          diag.id_email_present = typeof rawClaims.email === "string";
          diag.id_email_match = typeof rawClaims.email === "string" ? normalizedEmail(rawClaims.email) === expectedEmail : null;
          const idEv = inspectEmailVerified(rawClaims.email_verified);
          diag.id_email_verified_type = idEv.type;
          diag.id_email_verified_val = idEv.val;
        } catch {
          diag.jwt_decode_ok = false;
        }
      }
    }
    if (jwksKeys) {
      try {
        verifiedClaims = verifyLinkedInIdToken(tokens.id_token, jwksKeys, config.clientId, expected.nonce, evalNow);
        diag.jwt_sig_ok = true;
      } catch (err) {
        diag.jwt_sig_ok = false;
        recordOrThrow(err);
      }
    }
  }

  let profile: JsonObject | null = null;
  if (hasAccessToken && typeof tokens.access_token === "string") {
    const uiMeta: { status?: number } = {};
    try {
      profile = await jsonResponse(fetcher, USERINFO, "userinfo_request", {
        headers: { Authorization: "Bearer " + tokens.access_token, Accept: "application/json" },
      }, uiMeta);
      if (debug) {
        diag.userinfo_http_status = uiMeta.status ?? null;
        diag.userinfo_keys_types = summarizeKeysTypes(profile);
        diag.userinfo_sub_present = typeof profile.sub === "string" && profile.sub.length > 0;
        diag.sub_match = rawClaims ? profile.sub === rawClaims.sub : null;
        diag.userinfo_email_present = typeof profile.email === "string";
        diag.userinfo_email_match = typeof profile.email === "string" ? normalizedEmail(profile.email) === expectedEmail : null;
        const uiEv = inspectEmailVerified(profile.email_verified);
        diag.userinfo_email_verified_type = uiEv.type;
        diag.userinfo_email_verified_val = uiEv.val;
      }
    } catch (err) {
      diag.userinfo_http_status = uiMeta.status ?? null;
      recordOrThrow(err);
    }
  }

  if (!firstError && verifiedClaims && profile) {
    try {
      if (profile.sub !== verifiedClaims.sub) fail("subject_mismatch");
      verifyEmailClaims(profile, verifiedClaims, expectedEmail);
    } catch (err) {
      recordOrThrow(err);
    }
  }

  if (debug) debug(diag);
  if (firstError) throw firstError;
  if (!verifiedClaims) return fail("invalid_id_token");
  // Deliberately do not return or persist either token. This is a historical sign-in receipt,
  // not current API authorization, a browser session, or Sales Navigator access.
  return { sub: verifiedClaims.sub, email: expectedEmail, verifiedAt: evalNow };
}

export function ensureOidcSchema(db: DB) {
  db.exec(`CREATE TABLE IF NOT EXISTS linkedin_oidc_attempts (
    state_hash TEXT PRIMARY KEY, operator_id TEXT NOT NULL, account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    email TEXT NOT NULL, nonce TEXT NOT NULL, client_id TEXT NOT NULL, redirect_uri TEXT NOT NULL, expires_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS linkedin_oidc_receipts (
    account_id TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE, operator_id TEXT NOT NULL,
    email TEXT NOT NULL, client_id TEXT NOT NULL, subject TEXT NOT NULL, verified_at INTEGER NOT NULL,
    UNIQUE(client_id, subject)
  );`);
}
export function createOidcAttempt(db: DB, owner: string, accountId: string, email: string, config: OidcConfig, binding: string, now = seconds()) {
  if (!validBinding(binding)) throw new Error("Invalid browser binding");
  const state = random(), nonce = random();
  db.prepare("DELETE FROM linkedin_oidc_attempts WHERE expires_at <= ? OR (operator_id = ? AND account_id = ?)").run(now, owner, accountId);
  db.prepare("INSERT INTO linkedin_oidc_attempts VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(attemptKey(state, binding), owner, accountId, normalizedEmail(email), nonce, config.clientId, config.redirectUri, now + TTL);
  const url = new URL(AUTHORIZATION);
  url.search = new URLSearchParams({ response_type: "code", client_id: config.clientId, redirect_uri: config.redirectUri,
    scope: "openid profile email", state, nonce }).toString();
  return { authorizationUrl: url.toString() };
}
export type AttemptFailureReason =
  | "invalid_state"
  | "missing_binding_cookie"
  | "invalid_binding_cookie"
  | "attempt_not_found"
  | "attempt_owner_mismatch"
  | "attempt_expired";

export type ConsumeOidcAttemptResult =
  | { attempt: OidcAttempt }
  | { error: AttemptFailureReason };

export function consumeOidcAttemptDetailed(
  db: DB,
  owner: string,
  state: string,
  binding: string,
  now = seconds(),
): ConsumeOidcAttemptResult {
  if (!validBinding(state)) return { error: "invalid_state" };
  if (!binding) return { error: "missing_binding_cookie" };
  if (!validBinding(binding)) return { error: "invalid_binding_cookie" };
  const key = attemptKey(state, binding);
  const attempt = db
    .prepare(
      "DELETE FROM linkedin_oidc_attempts WHERE state_hash = ? AND operator_id = ? AND expires_at > ? RETURNING account_id, email, nonce, client_id, redirect_uri",
    )
    .get(key, owner, now) as OidcAttempt | undefined;
  if (attempt) return { attempt };
  const existing = db
    .prepare("SELECT operator_id, expires_at FROM linkedin_oidc_attempts WHERE state_hash = ?")
    .get(key) as { operator_id: string; expires_at: number } | undefined;
  if (!existing) return { error: "attempt_not_found" };
  if (existing.operator_id !== owner) return { error: "attempt_owner_mismatch" };
  if (existing.expires_at <= now) return { error: "attempt_expired" };
  return { error: "attempt_not_found" };
}

export function consumeOidcAttempt(db: DB, owner: string, state: string, binding: string, now = seconds()): OidcAttempt | undefined {
  const result = consumeOidcAttemptDetailed(db, owner, state, binding, now);
  return "attempt" in result ? result.attempt : undefined;
}
export function recordOidcReceipt(db: DB, owner: string, accountId: string, config: OidcConfig, receipt: { sub: string; email: string; verifiedAt: number }): boolean {
  const row = db.prepare("INSERT INTO linkedin_oidc_receipts (account_id, operator_id, email, client_id, subject, verified_at) SELECT id, ?, ?, ?, ?, ? FROM accounts WHERE id = ? AND lower(trim(email)) = ? ON CONFLICT(account_id) DO UPDATE SET operator_id=excluded.operator_id,email=excluded.email,client_id=excluded.client_id,subject=excluded.subject,verified_at=excluded.verified_at WHERE linkedin_oidc_receipts.client_id=excluded.client_id AND linkedin_oidc_receipts.subject=excluded.subject RETURNING account_id")
    .get(owner, receipt.email, config.clientId, receipt.sub, receipt.verifiedAt, accountId, receipt.email);
  return !!row;
}
export function listOidcReceipts(db: DB, owner: string, config: OidcConfig) {
  return db.prepare("SELECT r.account_id, r.verified_at FROM linkedin_oidc_receipts r JOIN accounts a ON a.id=r.account_id WHERE r.operator_id=? AND r.client_id=? AND r.email=lower(trim(a.email))").all(owner, config.clientId);
}
