# Release identity and validation

Linki uses two distinct version values. Keep the product release in `VERSION` and the private npm package identity in `package.json` and the root of `package-lock.json`. They need not match one another. The package metadata and its lockfile must agree. Do not update dependencies or change the private package version merely to make it equal to the product release.

At the reviewed baseline, `VERSION` is `1.7.4`; the private npm package and lockfile are `0.1.0`. `Dockerfile` exposes the `APP_VERSION` build argument (default `dev`). `lib/update-check.ts` reads it, `/api/system/update` returns it, and `components/layout/Sidebar.tsx` displays it. The existing update checker references upstream releases; an upstream release notification does not establish that a DXBMARK fork build is available.

## Validate source metadata

Run with Node.js 22 from the repository root:

```sh
node scripts/check-release-metadata.mjs
node --test tests/release-metadata.test.mjs
```

The check validates the source product version, private npm identity and lockfile root. It does not install dependencies or attest an image.

## Validate a future release candidate

From a clean, reviewed checkout, before building any release image:

```sh
VERSION=$(cat VERSION)
REVISION=$(git rev-parse HEAD)
node scripts/check-release-metadata.mjs --release-version "$VERSION" --revision "$REVISION"
```

For an authorized isolated build, supply the validated `APP_VERSION` and OCI version and revision labels to the existing Docker build. Record the resulting immutable image digest, inspect the image labels and runtime `APP_VERSION`, and compare the authenticated application version endpoint and UI to `VERSION`. Retain the exact commit, build logs and image digest in the release record. The labels alone are not an attestation and the existing Compose file does not guarantee a fork-owned image; that is a separate container reproducibility task (#7).

A source metadata check is not evidence of production build success, runtime UI verification, security clearance, or permission to deploy. A mismatched version, revision, dirty checkout, missing image evidence or runtime mismatch blocks release acceptance. Keep the existing upstream license and notices.
