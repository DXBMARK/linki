# Authorized list intake preflight

This optional Node.js 24 utility is a read-only scope check for a private,
owner-approved native Linki list response (`id` and `targets`). It does not call
Linki, LinkedIn, n8n, a CRM, or an enrichment service. It does not treat a
stored LinkedIn URL or a successful CSV export as proof of authorized intake.

The actual source authorization must be independently established before a
trusted reviewer signs the manifest. Create the Ed25519 trust key outside
Linki; configure only its public part in the preflight runtime. Preserve the
original provider receipt and reconciliation privately. The manifest binds the
tenant, provider list, Linki list, short validity window, approved row IDs and
professional identity. Missing profile URLs from an official CRM feed remain
missing. Unapproved columns such as stored contact emails and phones are never
forwarded. A supplied company domain requires a signed same-domain evidence URL.
A URL check is not a verification of DNS, corporate identity or a mailbox.

The approved manifest must come from an explicitly approved official transfer
or provider feed that can prove membership in the exact original list. No
account credentials, browser cookies, internal platform APIs or scraper inputs
belong in this utility. Provider receipt references are opaque identifiers,
not records or secrets. The offline CLI emits counts only. No network, jobs,
outreach, application activation, new authentication surface, or data
retention is added. This does not change Linki's license or authorize hosted
third-party access.

Test with `node --test tests/authorized-list-intake.test.mjs`.
Use `preflight-cli.mjs` only with independently reviewed trust configuration.
Missing authorization or file permissions fail closed (exit code 2).
