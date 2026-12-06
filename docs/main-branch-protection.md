# Main branch protection — GOV-001 / QA-002

The repository owner authorized closing the governance and CI remediation. On 2026-12-06, branch protection was applied through GitHub's administrative API and confirmed by a separate read. Before this change, `main` was unprotected. The reviewed code baseline is `49073fc5cfbb6d8560ed56a8631a77419a917ecf`.

## Required policy

- Pull requests with at least one independent approving review; dismiss stale approvals and require approval of the latest reviewable push by someone other than its pusher.
- Require resolution of review conversations.
- Require `build`, `release-metadata`, `image`, and `static-security`, all from GitHub Actions app 15368. Require the branch to be up to date with main.
- Enforce the rules for administrators; no review bypass allowances. Do not permit force pushes or deletion of main.
- Never substitute manually set commit statuses for GitHub Actions checks, bypass protections, or self-approve a change as independent review.

## Verification

Read `GET /repos/DXBMARK/linki/branches/main` and `GET /repos/DXBMARK/linki/branches/main/protection` using an appropriately authorized connection. Inspect the effective checks, strictness, review requirement and destructive-operation restrictions. Verify an open pull request is blocked with missing or failing checks or without independent approval. Verify the exact candidate head against the four completed CI jobs and independent review before merging using an expected-head SHA; inspect the merged tree afterward. Record PR and run links and outcomes in #17 and #15. The policy configuration is already applied; this document does not itself enforce the rules or claim that acceptance testing has finished.

This documentation-only acceptance candidate changes no runtime code, dependency, workflow, deployment, or client account.
