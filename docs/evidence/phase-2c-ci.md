# Phase 2B/2C — remote integration evidence

Copyright (c) 2026 Eduardo Yauri.

## Recorded baseline — 2026-12-02

GitHub Actions run 46956227442, job 143731179802, head 1ed1320132f2ca93f62968296dce8fd456b91f00, parent 686221b726cf3ba7be2e5dfbdfb01fc114432e18.
https://github.com/Emmakex/social-media-manager/actions/runs/46956227442

Checkout log confirms synthetic merge f18f11d of the service head into the MongoDB branch. Raw job logs show 19/19 unit and simulator tests and 4/4 real MongoDB integration tests passed; both suites report zero failures, cancellations or skips. Job conclusion success. The integration uses two clients and a disposable MongoDB service; no external social account is used. This confirms these source revisions together, not a production deployment.

## Reproducibility gate

This change pins TypeScript 5.9.3 and @types/node 22.15.3, adds strict no-emit checking over source and tests, and configures CI to use npm ci whenever the lockfile exists. When no lockfile exists yet, the temporary bootstrap installs dependencies and prints the generated public-registry lockfile in base64 with its SHA-256 for review. The lockfile must be captured from actual CI, verified, committed and retested using npm ci; then remove the fallback and diagnostic log. No lockfile or static-check pass is claimed yet. Run Core CI on feat/mcp-publication-service. Do not merge based on the earlier green run alone.

Remaining before production: official MCP transport, verified authentication and separate owner UI, database schema enforcement and recovery, account authorization/revocation, OAuth and real provider validation. No real publishing permitted.

## Strict typecheck and lockfile capture

Run 46957080602, job 143734297899, source 8266ef13fbe95da02b124be31c5374914eb708e4: strict typecheck passed; 19/19 unit and 4/4 integration tests passed. Recovered the exact generated lockfile from the job log and independently computed SHA-256: cd3df8ddd11402f71dcc9756c0a28531285f5cb44e17f3076bb213bba466c8e7. All 15 resolved dependencies use the public npm registry and SHA-512 integrity values. Direct versions match package.json. Bootstrap fallback and lockfile diagnostic output have been removed. The next run must certify npm ci against this committed file before merge. This is not a security or license audit of the dependency tree.
