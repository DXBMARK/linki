# Private data-only evaluation

This is an opt-in, single-operator evaluation mode, not tenant isolation or a hosted customer service. Normal mode is unchanged when the profile is unset or explicitly normal. An invalid configured profile denies API access and disables the application background runner and update poll.

Use an isolated, freshly prepared database, private authenticated ingress and an external deny-by-default egress policy. Provision the designated owner offline through an independently reviewed administrative procedure. Set LINKI_DEPLOYMENT_PROFILE=data-only, LINKI_EVALUATION_OWNER_ID to the immutable existing user UUID, and a strong NEXTAUTH_SECRET. Do not enable signup to bootstrap the owner. Do not use a shared production database or copy client credentials.

The permitted API subset supports owner-only list/contact reads, limited creation, CSV template and CSV import. It deliberately denies signup, password changes, destructive operations, external integrations, enrichment, campaigns and automation. The standard UI may display unavailable actions; this profile does not promise complete UI coverage or actual CSV export. Use the restricted API only in a controlled evaluation. No credentials, real leads or outreach are authorized by this change.

The owner is bound to the signed account subject rather than a mutable or case-folded email. Normal service-secret authorization is not accepted as a substitute for an owner session. Profile policy unit tests and a native local HTTP integration smoke run in CI. These tests are not proof of network egress isolation, complete authorization of normal mode, or deployment acceptance. Follow the upstream license and do not provide managed third-party access.
