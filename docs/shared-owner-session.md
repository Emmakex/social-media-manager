# Owner experience — integrated multimedia candidate

The existing text approval verifier in the private owner-review.json remains the only browser login in integrated multimedia mode. Existing credentials, database roles, OAuth realm, connector and provider enrollment remain unchanged. The two legacy multimedia verifiers remain in the private config for rollback compatibility but are no longer used for login in this candidate.

All three owner pages use the same host-only Secure/HttpOnly/SameSite=Strict session. A login has a fixed ten-minute lifetime (not extended by an approval). Each page issues a one-use action-domain-bound challenge; opening a new confirmation invalidates the previous one. Separate exact review and execution grants and provider idempotency checks remain intact. Standalone legacy modes retain their existing cookie and logout behavior.

No migration, restart, production deployment, or LinkedIn operation is performed by this commit. Production rollout requires green CI and an isolated browser smoke test with the existing approval key. After successful deployment, old multimedia keys can be retired in a separate reviewed migration; do not delete recovery configuration before validating rollback.

The integrated runtime now uses a one-time operator policy (see routine-media-policy.md), not per-post SSH gate files. Exact-file, grant, expiry, fresh OAuth, ledger and provider checks still apply. The private routine policy is a kill switch and never a grant. Legacy isolated modes retain their short-lived gate files.
