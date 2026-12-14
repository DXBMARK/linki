# Debian runtime dependency candidate

## Purpose

The Debian native runtime uses an existing read-only application release archive mounted at `/work`. A runtime installation of Chromium is not durable: the filesystem is read-only and the private runtime network need not resolve the download CDN. The candidate adds the browser and OS libraries at build time, without changing application source or the existing release archive.

`Dockerfile.debian-runtime` has three stages:

- `app-build`: a clean, pinned Debian Node build of the reviewed application used as a disposable test fixture.
- `runtime-base`: Debian 13 (Trixie) candidate using the official Node 24.24.0 slim image. CI resolves the exact version tag to an immutable registry digest, verifies the OS and Node version, applies available distribution updates, installs the locked browser, and removes build-only global package managers. No application source, customer records, live secrets or fixture database is included. The Bookworm build stage remains as a compatibility fixture; the actual old Dokploy release archive still needs independent acceptance.
- `runtime-fixture`: test-only application image used to populate a disposable release volume.

The existing entrypoint, application release, state volume, authentication configuration and reverse proxy are not changed on the live service. The existing Alpine Dockerfile and its independent gates remain unchanged. Before deployment, independently confirm that the live startup contract does not require npm, npx, Yarn or Corepack. If it does, stop and review a compatible startup design rather than bypassing the image scan.

## Security remediation evidence

Run 49045115110 / artifact 16646464693 reported 164 HIGH/CRITICAL package findings (95 distinct CVE identifiers) per image, including 120 findings with no fixed version listed. Its SBOM traced 28 findings to the bundled npm toolchain, not Linki's npm lock. Debian 12 entered LTS in July 2026; the new candidate targets Debian 13 instead of assuming Bookworm upgrades can resolve every finding.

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
