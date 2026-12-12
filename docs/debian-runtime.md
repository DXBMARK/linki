# Debian runtime dependency candidate

## Purpose

The Debian native runtime uses an existing read-only application release archive mounted at `/work`. A runtime installation of Chromium is not durable: the filesystem is read-only and the private runtime network need not resolve the download CDN. The candidate adds the browser and OS libraries at build time, without changing application source or the existing release archive.

`Dockerfile.debian-runtime` has three stages:

- `app-build`: a clean, pinned Debian Node build of the reviewed application used as a disposable test fixture.
- `runtime-base`: pinned Debian Node runtime, browser libraries and browser binaries selected by the application's locked Playwright dependency. No application source, customer records, live secrets or fixture database is included.
- `runtime-fixture`: test-only application image used to populate a disposable release volume.

The existing entrypoint, application release, state volume, authentication configuration and reverse proxy are not part of this change. The existing Alpine Dockerfile and its independent gates remain unchanged.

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
