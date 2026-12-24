# Official LinkedIn integration — release boundary

> **NE-OPS-043, owner decision (2026-12-22):** browser automation is available again behind the
> server switch `LINKI_LINKEDIN_AUTOMATION=enabled`. Where the notes below say automation is always
> denied, they describe a server with the switch off, which is the default. LinkedIn's terms
> prohibit automation and the account can be restricted or closed. The first enabled start pauses
> campaigns and cancels LinkedIn imports left from before. CAPTCHA is never solved or bypassed.
> To roll back, remove the variable and redeploy.
>
> **NE-OPS-045 (2026-12-24):** that switch covers reading in the operator's own browser. A LinkedIn session
> stored on the server, and every automatic visit, invitation or message, needs a second switch,
> `LINKI_LINKEDIN_SERVER=enabled`, which is off by default. Email campaigns run without either session:
> they need a mailbox. A campaign with LinkedIn steps is refused with the reason while the second switch is off.

- Register a LinkedIn developer application owned by the actual operator. Request **Sign In with LinkedIn using OpenID Connect**; the supported sign-in scopes are openid, profile and email.
- Exact staging redirect URI: https://openenrich-staging.dxbmark.com/leadops/linki/api/linkedin/connect
- Set LINKI_LINKEDIN_CLIENT_ID, LINKI_LINKEDIN_CLIENT_SECRET and LINKI_LINKEDIN_REDIRECT_URI as server-side configuration; never commit credentials. Keep the configured auth origin and existing base path.
- A verified sign-in receipt is historical evidence of identity, not access to connections, Sales Navigator lists or messages. Do not substitute cached or absent values for live metrics.
- Browser-backed operations are denied, including old saved sessions. The mixed autonomous workflow runner (including its email tracks) is paused; no automatic reactivation. Local contact/company/list management and CSV access remain available. Preserve existing state and backups; resolve active work before cutover.
- Separately approved provider API products and user consent, plus tests for the exact permitted operations, are required before enabling any live data functionality. Do not use a browser fallback.
- Live acceptance: owner signs in via the official provider and verifies receipt, wrong-account and denied-consent cases, unchanged saved state, and blocked legacy operations. Fixture tests alone do not prove live sign-in.

## NE-OPS-038 provider contract and acceptance
Official references:
- https://www.linkedin.com/oauth/.well-known/openid-configuration
- https://learn.microsoft.com/en-us/linkedin/shared/authentication/authorization-code-flow
- https://learn.microsoft.com/en-us/linkedin/consumer/integrations/self-serve/sign-in-with-linkedin-v2
- https://learn.microsoft.com/en-us/linkedin/sales
- https://learn.microsoft.com/en-us/linkedin/sales/sync-services/getting-started
- https://learn.microsoft.com/en-us/linkedin/marketing/integrations/lead-sync/leadsync

Flow: browser session → same-origin account-specific POST → single-use state bound to independent HTTPS HttpOnly browser cookie → official authorization page → consent → exact HTTPS callback → server-side code exchange → pinned LinkedIn signing keys and claims validation → UserInfo with subject match → verified email match → durable account receipt → Settings GET receipt. No provider tokens or private profile data in client response or logs. The documented token response may omit token_type; explicit non-Bearer types fail. Live discovery and published sample disagree on issuer; only the two exact official strings are accepted. Optional email claims require a complete verified email pair in an authenticated source, with no conflicting claims. Missing or mismatched nonce still fails; do not silently downgrade the requested nonce check. Failure redirects carry only a bounded diagnostic code; neither redirect text nor a successful local HTTP response is authentication evidence.

Acceptance gates:
1. Exact-head CI build, container, security and native runtime checks.
2. Persist existing callback, private server configuration and release identity. No new secrets in git. Preserve state, proxy and data boundaries.
3. Owner-controlled live sign-in: after Allow, return to the exact path and obtain a receipt for the intended account through authenticated status endpoint. Refresh and verify receipt persists. No automatic retries. If rejected, collect the fixed reason code and correct the specific failure before proceeding.
4. Validate local list/contact/company operations and existing records without external activity. Do not infer data access from sign-in.
5. SNAP Sync Services are restricted to approved partners, and cover CRM validation and profile associations, not arbitrary saved-list export. LinkedIn currently reports no onboarding of new Sales Navigator API partners. Assess approved CRM partner workflow for the exact saved list before claiming support. Marketing Lead Sync handles submitted Lead Forms, not Sales Navigator saved leads. Do not request unrelated scopes as a substitute.
6. Live data acceptance requires documented permission for each operation, approved use case, and pilot showing actual saved-list membership/count and durable records. Until then the status is not production-ready; no fabricated count, browser automation fallback or automatic outreach.
