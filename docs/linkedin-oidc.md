# Official LinkedIn sign-in

The Settings account action uses the LinkedIn OAuth 2.0 authorization-code flow with OpenID Connect. It requires a registered LinkedIn developer application with the **Sign In with LinkedIn using OpenID Connect** product and the `openid profile email` scopes. The operator enters credentials and grants permission on LinkedIn, not in Linki.

## Configuration

Set these server-side environment variables through the deployment secret/configuration manager:

- `LINKI_LINKEDIN_CLIENT_ID`
- `LINKI_LINKEDIN_CLIENT_SECRET`
- `LINKI_LINKEDIN_REDIRECT_URI` — the configured HTTPS Linki public origin + its existing base path + `/api/linkedin/connect`. Register this exact URI in the application settings.

Do not commit secrets. The route is disabled when the configuration is missing or mismatched. It uses the existing authenticated operator session, a single-use database-backed state and nonce, provider token signature/claim validation, and a matching verified account email. It records a sign-in receipt only. Access tokens and ID tokens are not stored. A receipt does not mean the account has a currently valid browser session or API grant.

Sign-in does not grant contact, lead, analytics or outreach permissions; those must be handled through separately approved official API products. Legacy credential and cookie submissions are disabled. Existing session data is retained and is not presented as verified authorization. Missing statistics must not overwrite historical data with fabricated zeros.

## Acceptance before deployment

- Full repository CI successful (including runtime and sandbox checks).
- Dedicated application registration and redirect verified; callback paths must not log authorization codes.
- User-controlled official sign-in, callback, recorded receipt; denied consent and expired/replayed state fail closed.
- No browser-session flag elevation or inferred lead import authorization.

References:
- https://learn.microsoft.com/en-us/linkedin/consumer/integrations/self-serve/sign-in-with-linkedin-v2
- https://learn.microsoft.com/en-us/linkedin/shared/authentication/authorization-code-flow
- https://learn.microsoft.com/en-us/linkedin/shared/authentication/getting-access
