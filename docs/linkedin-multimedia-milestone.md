# LinkedIn personal publishing — operational milestone (2026-12-11)

## Validated scope
- Existing OAuth resource and connector; no separate issuer, domain or connector.
- Text publication: accepted provider receipt and owner-confirmed visibility (December 4).
- Image publication: actual ChatGPT attachment ingestion, normalization, exact draft, review, one-publication authorization and provider acceptance (December 11). Durable receipt confirmed accepted, verified=false, reconciliationRequired=true, retryAllowed=false. Independent visual reconciliation pending.
- Simplified owner workflow: one original owner password, ten-minute session, distinct action-bound confirmations, no per-publication SSH. Owner explicitly confirmed a single password prompt.
- Fresh attachment ingestion under the deployed routine policy succeeded without temporary gate activation. A private certification draft was reviewed and authorized but deliberately never submitted; its grant must expire unused.

## Evidence
- Deployed source: [751e5c6](https://github.com/Emmakex/social-media-manager/commit/751e5c6da2ca47a0fbc3a180f775009cee021494).
- [CI 48770723579](https://github.com/Emmakex/social-media-manager/actions/runs/48770723579): four active jobs successful; optional issuer-lab skipped. Core npm tests: 217 passed, zero failed.
- Operator deployment: 16 local tests passed; service active, correct metadata, anonymous access denied, three owner entry routes responded. A transient 502 during restart recovered.
- [Deployment evidence](https://github.com/Emmakex/social-media-manager/pull/52#issuecomment-7621528683).
- [Functional smoke](https://github.com/Emmakex/social-media-manager/pull/52#issuecomment-7621612823).
- [Owner confirmation](https://github.com/Emmakex/social-media-manager/pull/52#issuecomment-7621640852).

## Boundaries and operation
The routine policy is a private operator kill switch, not a publication grant. Every provider submission still requires an exact owner-authorized plan, fresh OAuth authorization, unexpired credentials and grant, and exclusive durable claim. Never repeat an uncertain submission. Retain old private configuration for rollback; do not expose credentials. No new provider operation or deployment is required for this documentation.

Native-library and OS advisory clearance is not asserted. Token lifecycle, provider API changes, operational monitoring and visual reconciliation remain maintenance obligations. Additional media formats, scheduling and networks are not included. The source milestone is not a claim of full product version 1.0 or a third-party security certification.

## Commercial PNG reconciliation and target-policy correction (2026-12-11)
- Actual production rejections were at TARGET, before download, due to HOST_MISMATCH. The owner observed the second storage hostname in the redacted gateway diagnostic. DNS public IPv4 and TLS checks passed from the target host; these are not independent ownership verification.
- The owner explicitly activated the exact two-host v2 policy. Gateway source [04914e7](https://github.com/Emmakex/social-media-manager/commit/04914e798c001cecb6ed588adf28488119b91e1e), [CI 48829245367](https://github.com/Emmakex/social-media-manager/actions/runs/48829245367): all four required jobs successful, optional issuer-lab skipped. The operator reported 12 local tests passed, exact two hosts, existing scopes preserved, worker socket unchanged and metadata recovered after a transient restart 502.
- Actual commercial PNG: 1254 x 1254, 1,438,014 normalized bytes, private asset receipt. The original review plan expired; a fresh plan used the same asset, not a new upload. The owner reviewed and authorized the replacement plan. One actual submission returned accepted with imageIdKnown and providerIdKnown, retryAllowed=false. Subsequent execution receipt returned the same state. The owner confirmed visual display on LinkedIn on December 11. This is owner-reported visual reconciliation, not an independent automated provider read; the stored provider receipt still reports verified=false and reconciliationRequired=true. No second submission is authorized.
- The complete commercially scoped PNG flow is operational. WebP code and tests passed CI but the actual production normalizer was deliberately preserved. Production WebP activation requires exact installed worker identification, native review, isolated test and rollback, then actual authorized synthetic ingestion without posting. No general security clearance, additional networks, scheduling or 1.0 claim.

## Commercial WebP operational validation (2026-12-11)
- Operator verified the installed Pillow 13.0.0 files against the pinned wheel SHA-256; runtime reported libwebp 1.6.0 and CPython 3.12.3. Nine isolated candidate normalizer tests passed in 3.825 seconds, including WebP conversion, metadata removal, rejection cases and PNG/JPEG regression. This is integrity and functional evidence, not comprehensive native advisory clearance.
- Operator activated only the normalizer from commit 1333c789426d22cc8f5afa1d321b1a40533d6085, SHA-256 8654becbecb5eab1c45f9f6b136546d48449ebb3263f8faedd4f1fc1c10094e9, with backup retained. Existing gateway and socket remained active, with no gateway restart or dependency changes. Gateway source remains 04914e798c001cecb6ed588adf28488119b91e1e.
- Real commercial WebP attachment ingested through the existing ChatGPT MCP: normalized to PNG, 1254 x 1254, 1,089,551 bytes; normalized=true, provenanceVerified=false. Exact image draft reviewed and separately authorized by owner; one submission accepted, imageIdKnown=true, providerIdKnown=true, retryAllowed=false. Subsequent receipt lookup confirmed the same state.
- Owner-provided screenshot on December 11 shows the commercial Mail Manager post and its image in the LinkedIn profile activity feed. Machine receipt remains verified=false and reconciliationRequired=true; no resubmission. No private IDs or screenshot are committed. The static WebP operational gate is met for this specific flow; broader formats, networks and third-party security certification are not claimed. Routine publication used no SSH.
