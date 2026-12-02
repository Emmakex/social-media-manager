# Phase 2B — real MongoDB validation protocol

Status: prepared, not executed or certified as of 2026-12-02.

The Core CI workflow on feat/mongo-publication-store now starts a disposable MongoDB 8.0 service and installs the official Node.js driver at exact direct version 6.21.0. The dependency lockfile is not yet available because registry access from the authoring environment is unavailable; capture and review the lockfile before production or merge certification. The image tag 8.0 is a moving patch line, not a digest pin. The driver wrapper uses primary reads, majority read concern and acknowledged majority journaled writes; no live application or social provider is connected.

CI runs the original ten mock tests, five storage simulator tests, and four new actual MongoDB integration tests. Integration cases exercise independent client concurrency, revision/expiry/workspace guards, reconnect and ambiguous claim persistence, and correct positional updates for multiple plans. Tests use synthetic data in a uniquely named throwaway database and never accept a production URI. A client disconnect/reconnect is not evidence of process or database crash recovery or replica-set failover.

To run from GitHub: Actions > Core CI > Run workflow > branch feat/mongo-publication-store. The existing main workflow has workflow_dispatch. If disabled, enable Actions in repository settings first. Do not select any production or deployment workflow. No secrets are required.

Acceptance: inspect the run's source SHA, logs, 15 unit/simulator and 4 integration results, and driver installation outcome. Capture reproducible lockfile, schema validation and full static TypeScript checks; do not merge on a missing, skipped or failed run. The test service is standalone; production replica-set failover and crash reconciliation remain separate gates. No production writes or deployments are authorized.
