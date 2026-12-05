# LIC-001 — License review and release boundary
Reviewed on 2026-12-05. The exact fork LICENSE blob 83303a53bd4dce8dbd8d0e2f4a1131cd6aa7534d matches the upstream file at the time of inspection: https://github.com/moaljumaa/linki/blob/main/LICENSE . The entire text and copyright are retained unchanged. This is a Sustainable Use License, not unrestricted OSI-style open-source licensing. Do not treat a fork or modification as new hosting rights.

## Usage model and decision
| Model | Review outcome |
| --- | --- |
| Private internal DXBMARK evaluation on its own infrastructure, controlled synthetic data | Within internal-use language, subject to separate technical and data-source acceptance. |
| Consulting/support/integration for a client | The text permits this only where Linki itself is not the product being sold. Review the precise arrangement, client operation, and data handling before external use. |
| DXBMARK providing a running Linki instance to a third party, free or paid | Prohibited by the license absent appropriate written permission. The sole named hosting exception is non-transferable. **NO-GO.** |
| Redistributing source or image | Retain Linki LICENSE in full. Review all dependency notices, obligations, image OS/browser terms and distribution details before external redistribution. |

The review does not authorize client access, account automation, acquisition of Sales Navigator data, or a managed service. No assumption that the client's permission overrides LinkedIn terms. No commercial deployment or outbound contact is included. A permitted client-operated setup or written authorization from the rights holder must be evaluated independently. Qualified legal review is required before offering a commercial hosted service. The external-use release gate remains HOLD.

## Dependency inventory and obligations
Current lockfile: 755 installed-path entries (runtime + development, optional platform variants included). The script generates a complete path/version/license inventory, verifies installed identities, records actual top-level LICENSE/COPYING/NOTICE/COPYRIGHT/AUTHORS file hashes, and preserves copies as a CI review artifact. Not-installed optional platform variants are reported, not silently treated as reviewed. Two runtime entries lack lockfile license metadata: imap 0.8.19 and utf7 1.0.2. Their actual shipped license files, if present, are collected. Missing metadata or a file must be investigated before distribution; do not invent a license identifier.

MIT, BSD, ISC and similar permissive licenses generally require retaining notices. Apache-2.0 requires preserving applicable notices and license text, with attention to modification/NOTICE obligations. LGPL-3.0-or-later, MPL-2.0 and composite expressions require specific source/notice and distribution review; alternative-license expressions require a documented choice. CC-BY-4.0 may require attribution. Review BlueOak, Python-2.0 and remaining expressions individually. Lockfile metadata and notice collection are a starting inventory, not a complete legal determination for an image. Include OS/browser notices, source-offer obligations where applicable, and exact distributed artifact review before any release outside internal use.

## Acceptance and rollback
LIC-001 is a review task; approval of an external hosting business model is not implied by completing the review. Keep the upstream restriction intact, retain the exact-head CI inventory artifact and document unresolved questions. Any future external use requires a separately recorded affirmative licensing decision. No license terms changed; revert only this review tooling if necessary, preserving LICENSE and all applicable notices.
