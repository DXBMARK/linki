# Native glibc runtime dependency candidate

## Purpose

The Debian native runtime uses an existing read-only application release archive mounted at `/work`. A runtime installation of Chromium is not durable: the filesystem is read-only and the private runtime network need not resolve the download CDN. The candidate adds the browser and OS libraries at build time, without changing application source or the existing release archive.

`Dockerfile.debian-runtime` has three stages:

- `app-build`: a clean, pinned Debian Node build of the reviewed application used as a disposable test fixture.
- `runtime-base`: Ubuntu 24.04 LTS (Noble) compatibility candidate. CI resolves the official Ubuntu image to a registry digest and uses the Node 24.24.0 executable and official entrypoint from the previously verified Node distribution digest. Ubuntu supplies all OS shared libraries and security updates; no Debian shared libraries or global package managers are copied. The locked Playwright installer supplies Chromium and its official OS dependencies. The Bookworm build stage remains as a compatibility fixture; the actual old Dokploy release archive still needs independent acceptance. The historical filename and workflow check name are retained to avoid losing an existing required CI gate.
- `runtime-fixture`: test-only application image used to populate a disposable release volume.

The existing entrypoint, application release, state volume, authentication configuration and reverse proxy are not changed on the live service. The existing Alpine Dockerfile and its independent gates remain unchanged. Before deployment, independently confirm that the live startup contract does not require npm, npx, Yarn or Corepack. If it does, stop and review a compatible startup design rather than bypassing the image scan.

## Security remediation evidence

Run 49045115110 / artifact 16646464693 reported 164 HIGH/CRITICAL package findings (95 distinct CVE identifiers) per image, including 120 findings with no fixed version listed. Its SBOM traced 28 findings to the bundled npm toolchain, not Linki's npm lock. The patched Debian 13 run 49320297633 eliminated the 28 global npm findings and reduced total findings from 164 to 86 (40 distinct CVE IDs, one CRITICAL); all 86 had no listed fixed version. Both OS candidates passed native functional checks. Instead of repeatedly upgrading Debian, evaluate Ubuntu Noble: Canonical publishes patches for several unresolved Debian findings, including libxml2 CVE-2026-6653 and CVE-2026-86144, SQLite CVE-2026-119373 and util-linux CVE-2026-76642 (USN-9444-1). This is evidence for testing a supported alternative, not evidence that it is vulnerability-free.

References: https://ubuntu.com/security/CVE-2026-6653 ; https://ubuntu.com/security/CVE-2026-86144 ; https://ubuntu.com/security/CVE-2026-119373 ; https://ubuntu.com/security/notices/USN-9444-1 ; https://playwright.dev/docs/docker .

Official sources: https://www.debian.org/News/2026/20260712 ; https://github.com/docker-library/official-images/blob/master/library/node ; https://github.com/microsoft/playwright/blob/v1.58.2/packages/playwright-core/src/server/registry/nativeDeps.ts .

This is a testable remediation candidate, not a claim of zero vulnerabilities. The full strict HIGH/CRITICAL and secret scan remains mandatory. Retain the actual resolved base digest and package inventory; review and pin the accepted image before release.

## Acceptance

The Debian native runtime workflow verifies exact source identity; the candidate itself runs the existing application from a read-only disposable release volume. It tests Chromium, the prefixed application and existing private API policies, synthetic normal-mode startup without external network access, restart and disposable state persistence. Package and secret scans are mandatory.

The browser is selected by the exact Playwright lock. A separately downloaded browser executable is not necessarily covered by an OS/package scanner; obtain current vendor security evidence for the browser before any external-site usage or release. Do not treat a successful local smoke test as permission to access or automate a third-party account.

## Controlled rollout (not executed by CI)

1. Confirm the live service configuration and release identity using a scoped read-only inspection. Record the current image digest and exact settings; preserve a restorable state backup.
2. Verify the candidate's exact image digest, full acceptance and security evidence; test the approved release archive with its original startup contract, in isolation, without live records.
3. If all gates pass, replace only the approved runtime image and explicitly required browser environment in the existing service. Preserve the existing application archive, state volume, profile, authentication, PIN, route, entrypoint and network policy.
4. Recheck service health, application login and approved local operations, restart persistence and the rollback path. Do not activate external automation or customer data workflows as part of this change.
5. If a check fails, restore the recorded original image/settings. Never remove volumes or reset credentials to fix a browser dependency.

The workflow builds and scans local CI images only. It does not publish an image or deploy any environment.

## Playwright 1.66 browser refresh (NE-OPS-014)

The official Playwright 1.66.0 release specifies Chromium 160.0.8195.19. The npm lock was generated in run 49330008562 / artifact 16776102868 using the official npm registry and verified by npm ci. Only Playwright, Playwright Core and the removal of its former optional fsevents entry changed. The lockfile SHA-256 is `47e0142c5e4242a528132dfcdb946a130e5505e5e8a32c0047c2ce512537df62`. Exact browser version is asserted by the offline smoke test. References: https://playwright.dev/docs/release-notes and https://github.com/microsoft/playwright/blob/v1.66.0/packages/playwright-core/browsers.json . Browser package version, successful local tests and distribution scans do not imply authorization to access third-party sites or guarantee absence of browser CVEs. The old live release archive contains Playwright 1.58.2 and cannot simply be mounted over the new release; the new archive and image must match. No live cutover is performed by CI.
