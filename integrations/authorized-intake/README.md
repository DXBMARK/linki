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

## R1: Customer-owned references (schema 2)

The official-feed path is unchanged. A third source kind, `customer-authorized-reference`, supports a private pasted list of one opaque customer reference per line. A shared profile URL may be used only when the trusted policy explicitly permits that sharing/transfer; no LinkedIn request is made. Links are not evidence of permission or independent identity by themselves. The account owner must establish exact cohort membership through a permitted source; separate permission and identity evidence must already exist. Do not copy a Sales Navigator list or sign an unauthorized scrape as a customer record.

The signed document uses schema 2 and adds `authorization: {membershipRef, permissionRef, referenceMethod}` to the existing document. The configured trusted policy must match those exact evidence references and either `customer-owned-reference` or `permitted-shared-link`. Each signed record also includes `identitySourceKind` (`customer-owned-record`, `public-company-site`, or `public-business-registry`) and `identitySourceRef`, an opaque identifier for the independently retained evidence. The signing authority must review the actual records and transfer rights, not just their shape. `sourceRecordRef` identifies the original cohort receipt; retain the same receipt, permission and per-record evidence across pilot expansion. Do not create a signing key or claim authorization merely to unblock a test.

`persistCustomerReferenceBatch` validates the signature and every pasted reference, then atomically inserts the approved identity and membership in a dedicated single-tenant Linki SQLite list and records separate provenance. It rejects unrelated existing contacts, conflicting identities or membership, and repeated identifiers. Replay is idempotent; a 3–5-record pilot can expand to the exact 25 records in the same list. No email, phone, credentials or outbound actions are imported.

For private local internal operation only, back up the dedicated initialized data-only SQLite database, stop other writers, and set its file and parent directory to private permissions. Configure `LINKI_DEPLOYMENT_PROFILE=data-only`, `LINKI_DB_PATH`, `LINKI_APPROVAL_TRUST_KEY_FILE`, `LINKI_APPROVED_TENANT`, `LINKI_APPROVED_SOURCE_LIST`, `LINKI_APPROVED_STORED_LIST`, `LINKI_CUSTOMER_MEMBERSHIP_REF`, `LINKI_CUSTOMER_PERMISSION_REF`, and `LINKI_CUSTOMER_REFERENCE_METHOD` from the verified tenant configuration. Use Node 22.13+ with built-in SQLite. The existing empty dedicated list must already exist. In a private directory, run:

```sh
node integrations/authorized-intake/import-customer-references.mjs --stdin approval.json handoff.json
```

Paste one permitted reference per line and terminate input. Alternatively pass the path to a mode-0600 UTF-8 reference text file instead of `--stdin`. The signed approval JSON must be mode 0600. A new mode-0600 handoff file is created; the CLI prints only aggregate counts. The output contains sensitive approved records and signed evidence; store it privately and do not upload it publicly or paste it in logs. If output writing fails after commit, rerun with a new output path; the committed intake is idempotent. No client adapter submission occurs: downstream must verify the signature and source rights independently and enforce its own tenant-specific real-data policy before processing. This does not authorize managed third-party Linki hosting or external deployment.

Run `node --test tests/authorized-list-intake.test.mjs tests/customer-reference-intake.test.mjs` for isolated regression coverage.
