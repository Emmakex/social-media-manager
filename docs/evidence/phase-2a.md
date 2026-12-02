# Phase 2a — local validation evidence

Date: 2026-12-02. Source commit: ea87a30bc9811cd4e47fe8b08bb4cf37c4f430f0.
Runtime: Node v22.16.0. GitHub raw download and clone were unavailable in the test environment (DNS); the four source files were reproduced locally and Git blob hashes checked against the repository tree before execution:

| Path | Git blob SHA |
|---|---|
| package.json | 305c049196c5a963ef817f43a3f58df41d508db2 |
| src/core/publication.ts | 7f9e03658d639cd46c2d202569cdebd89a5c0f93 |
| src/providers/mock.ts | a313addf3ff87df56d38d8779ce53f27bbe46e61 |
| test/publication.test.ts | 490a6b56351d1499d457040423c3cd5d8a3d517a |

Commands: npm run check; npm test. Both exited 0. TAP summary: 10 tests, 10 pass, 0 fail, 0 cancelled, 0 skipped, 0 todo. Duration 220.938861 ms. Native TypeScript stripping emitted its experimental warning. Syntax check is not a full static typecheck.

No GitHub Actions run was observed for the original source commit. The workflow now selects the tested runtime explicitly and permits manual dispatch. This is local evidence only, not remote CI evidence or production certification. No account, external API, credential or deployment was used. The simulated core remains in-memory, not durable.
