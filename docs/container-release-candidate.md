# Reviewed fork container candidate
The former Compose reference to the upstream floating image is replaced by an explicit immutable registry repository and digest. The checked-in Dockerfile requires a reviewed official Node base digest. Build from a clean exact commit with APP_VERSION from VERSION and SOURCE_REVISION from git rev-parse HEAD. The private data-only Compose profile is intentionally not a general-purpose or client-hosted release. Preserve the existing ./data mount; take a verified backup before any later deployment. No deployment or registry publishing is authorized here.

Sources reviewed 2026-12-05:
- https://github.com/docker-library/official-images/blob/master/library/node (Node 22.23.5 trixie slim)
- https://nodejs.org/en/blog/release/v22.23.5
- https://tracker.debian.org/news/1832342/accepted-chromium-15608078129-1deb13u1-source-into-stable-security/
- https://github.com/aquasecurity/trivy/releases/tag/v0.77.0
- https://docs.docker.com/build/metadata/

The first bookworm image built and passed isolated runtime/restart/browser checks but returned 8 critical and 394 high package/version/advisory matches, including build-only kernel headers. It was rejected. This candidate uses supported Debian 13, a separate build stage, production npm dependencies, and no npm toolchain in the final image. A passing candidate requires exact-source metadata, locked installation, native app tests, container startup as non-root, network-none local fixture, persistent database restart, browser UI version check, package inventory, SBOM, and a current image vulnerability scan. No unresolved applicable high/critical finding is accepted. Local image ID and unsigned build metadata are evidence of the tested local image, not a published registry digest or signed attestation. The production release identity and distribution decision remain separate. Frozen snapshots must be reviewed whenever upstream security updates appear.

Never expose the normal shared-database mode as multi-tenant. Maintain external ingress authorization and egress controls. The data-only profile does not run external automation. Chromium is used only for local synthetic browser QA inside the network-none test; this is not a claim that browser automation against external services is approved or safe. Runtime secrets are generated for tests, never committed. Rollback: restore the previous reviewed immutable image and compatible backed-up database, not a floating upstream tag.

## License gate
Linki's full Sustainable Use License is preserved. It prohibits managed third-party access (free or paid) without appropriate permission. Internal evaluation and permitted consulting/integration are distinct from providing a running hosted service to a customer. No client-facing instance may be delivered until the rights holder grants the necessary permission or a permitted client-operated deployment is reviewed. Dependency license inventories are required before redistribution; a dependency vulnerability scan alone is not license clearance.
