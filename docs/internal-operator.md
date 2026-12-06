# Private internal operator profile
Set `LINKI_DEPLOYMENT_PROFILE=internal-operator` at build and runtime for the
managed staging workspace. Use the same existing immutable owner ID, native
session secret and database path; do not restart or rekey the independent
operator-entry proxy merely to switch the native build. Keep the app backend on
its ingress-only Docker network. This mode is single-operator and is not a
commercial hosting license or a tenant authorization model.

The profile allows original workspace/dashboard, settings (including the native
Integrations tab), inbox index, email health, dialer statistics/scripts, and
campaign management pages. SQLite-only draft/account metadata edits are
allowlisted per method. Integrations return configured state without decrypting
or returning any key suffix. Separate existing CSV handling remains scoped to
the authenticated operator; it is not a permission to extract client lists.

External providers, auth/session imports, remote inbox threads, run creation/
start/enrollment, SMTP or LinkedIn sending, premium-only routes, and external
worker side effects stay disabled. Global runner and update polling still start
only in the normal profile. Local deletion is available for standalone records. Conflicts protect campaign history, dependent senders, templates in use and cohorts with signed intake evidence. Integration setup is local and write-only: API responses report only configured state.
The browser-facing status is not an authorization boundary: the server deny
list does not rely on any visual control or environment sent to the browser.

Run `node --test tests/internal-operator-policy.test.mjs`, then build with
`LINKI_BASE_PATH=/leadops/linki LINKI_DEPLOYMENT_PROFILE=internal-operator npm run build -- --webpack`.
Run `node tests/internal-operator-browser.mjs` with Chromium installed or
set `LINKI_CHROMIUM`. The suite uses temporary loopback and no client data.
