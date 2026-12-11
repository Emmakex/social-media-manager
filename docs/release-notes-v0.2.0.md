# v0.2.0 — LinkedIn personal publishing milestone (release preparation)

Scoped release, not general availability or third-party security certification.

## Certified operational scope
- Official OAuth and existing ChatGPT MCP connection, personal LinkedIn text and single-image posts (PNG and static WebP normalized to PNG).
- Private image normalization, exact content review, one owner-authorized submission, durable acceptance receipt, no automatic retry.
- One-password owner session and routine operation without per-publication SSH.
- Exact two-destination media policy, explicit operator opt-in, redacted failure stages and rollback.
- Real commercial PNG acceptance and subsequent owner-confirmed visual display on 2026-12-11. The machine receipt remains unverified, with reconciliation required; no re-send.

## Source versus deployment
- Deployed gateway source: 04914e798c001cecb6ed588adf28488119b91e1e; CI run 48829245367 successful; 12 local tests passed.
- Static WebP to PNG: pinned-wheel integrity, nine isolated OVH tests, worker activation with rollback backup and actual commercial ingestion/publication validated on 2026-12-11. One accepted submission, matching durable receipt and owner-provided visual confirmation; machine receipt remains unverified. No dependency changes or gateway restart.
- Existing native-library/OS security review limitations remain. No new formats beyond static PNG/JPEG/WebP source, provider scopes, or networks authorized by this release.
- See [milestone](linkedin-multimedia-milestone.md), [routine policy](routine-media-policy.md), and [normalizer](../media/README.md).

Operational WebP check completed. Final release publication remains gated on review of the final source commit, CI and integration. No production deployment by GitHub release.
