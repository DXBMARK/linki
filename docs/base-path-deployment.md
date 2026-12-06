# Native Linki behind a private path

The default is unchanged. To place the native app under `/leadops/linki`:

- Set `LINKI_BASE_PATH=/leadops/linki` at **build and start**. This is a Next.js build-time setting; rebuild if it changes.
- Set `NEXTAUTH_URL=https://<trusted-host>/leadops/linki/api/auth` at runtime, with the full NextAuth path and no trailing slash. HTTPS is required except on a loopback development machine. The app refuses the prefixed authenticated surface if that URL is missing or invalid.
- Require an independently authenticated private-access policy before forwarding any `/leadops/linki` path; do not expose the Next listener directly. Preserve the prefix for pages, API, assets and callbacks. Do not strip the prefix or create aliases at `/api` or `/_next`. Do not cache account-bearing or session responses. Existing Linki authentication remains required and is not replaced by path routing.
- The prefixed app uses distinct host-only, HttpOnly, SameSite=Lax cookies scoped to the configured path, and Secure cookies under HTTPS. Cookie paths do not isolate scripts on the same origin; apply the same trusted-origin boundary to peer content before accepting a shared-origin launch.
- The supported private evaluation uses `LINKI_DEPLOYMENT_PROFILE=data-only` and the existing owner policy. This change does not enable LinkedIn account access, imports requiring LinkedIn or third-party provider credentials, or background automation.
- Verify after `LINKI_BASE_PATH=/leadops/linki npm run build` with `LINKI_TEST_BASE_PATH=/leadops/linki node tests/data-only-app-smoke.mjs` and `LINKI_TEST_CHROMIUM=/path/to/chromium node tests/native-prefix-browser.mjs`. These launch isolated loopback servers and temporary databases, without visiting LinkedIn.
