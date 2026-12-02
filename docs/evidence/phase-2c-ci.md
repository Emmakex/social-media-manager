# Phase 2B/2C — remote integration evidence

Copyright (c) 2026 Eduardo Yauri.

## Recorded baseline — 2026-12-02

GitHub Actions run 46956227442, job 143731179802, head 1ed1320132f2ca93f62968296dce8fd456b91f00, parent 686221b726cf3ba7be2e5dfbdfb01fc114432e18.
https://github.com/Emmakex/social-media-manager/actions/runs/46956227442

Checkout log confirms synthetic merge f18f11d of the service head into the MongoDB branch. Raw job logs show 19/19 unit and simulator tests and 4/4 real MongoDB integration tests passed; both suites report zero failures, cancellations or skips. Job conclusion success. The integration uses two clients and a disposable MongoDB service; no external social account is used. This confirms these source revisions together, not a production deployment.

## Reproducibility gate

This change pins TypeScript 5.9.3 and @types/node 22.15.3, adds strict no-emit checking over source and tests, and configures CI to use npm ci whenever the lockfile exists. When no lockfile exists yet, the temporary bootstrap installs dependencies and prints the generated public-registry lockfile in base64 with its SHA-256 for review. The lockfile must be captured from actual CI, verified, committed and retested using npm ci; then remove the fallback and diagnostic log. No lockfile or static-check pass is claimed yet. Run Core CI on feat/mcp-publication-service. Do not merge based on the earlier green run alone.

Remaining before production: official MCP transport, verified authentication and separate owner UI, database schema enforcement and recovery, account authorization/revocation, OAuth and real provider validation. No real publishing permitted.
