# Official LinkedIn integration — release boundary
- Register a LinkedIn developer application owned by the actual operator. Request **Sign In with LinkedIn using OpenID Connect**; the supported sign-in scopes are openid, profile and email.
- Exact staging redirect URI: https://openenrich-staging.dxbmark.com/leadops/linki/api/linkedin/connect
- Set LINKI_LINKEDIN_CLIENT_ID, LINKI_LINKEDIN_CLIENT_SECRET and LINKI_LINKEDIN_REDIRECT_URI as server-side configuration; never commit credentials. Keep the configured auth origin and existing base path.
- A verified sign-in receipt is historical evidence of successful provider authentication (not legal identity verification), not access to connections, Sales Navigator lists or messages. Do not substitute cached or absent values for live metrics.
- Browser-backed operations are denied, including old saved sessions. The mixed autonomous workflow runner (including its email tracks) is paused; no automatic reactivation. Local contact/company/list management and CSV access remain available. Preserve existing state and backups; resolve active work before cutover.
- Separately approved provider API products and user consent, plus tests for the exact permitted operations, are required before enabling any live data functionality. Do not use a browser fallback.
- Live acceptance: owner signs in via the official provider and verifies receipt, wrong-account and denied-consent cases, unchanged saved state, and blocked legacy operations. Fixture tests alone do not prove live sign-in.
