# Image review persistence and retention — review-only candidate

Date: 2026-12-05. Scope: PR #52, offline image review. No production provisioning, provider access, OAuth grants, public routes or publishing capability.

## Collection contracts

| Collection | Contract | Retention |
| --- | --- | --- |
| image_draft_previews | Immutable image-draft-review-v1, workspace-bound, plan hash, executionEligible=false; default unique _id | Single unconditional TTL index image_draft_expiry_v1 on purgeAt ascending, expireAfterSeconds=0 |
| image_review_ledger | Immutable linkedin-image-review-v1 evidence, unique plan ID, approvedAt/expiresAt, plan and image hashes, executionEligible=false | No TTL index in this candidate; separately approved evidence retention/deletion policy required |

Draft lifetime is at most 15 minutes and never extends past the source asset's expiration. The application rejects reads at the exact expiration boundary, independently of Mongo's asynchronous TTL monitor. Draft records include private commentary and image descriptor/ALT but never store image bytes. The independent evidence ledger includes identifiers, account binding, timestamps and hashes, not the text, ALT or bytes. A reviewed record surviving draft deletion is not authority to execute or proof of a LinkedIn publication.

The review composition must use connectImageDraftPort and connectImageReviewPort on the exact dedicated collections. The former rejects a missing, invalid, partial, sparse or competing TTL index; the latter requires the ordinary _id index and rejects any TTL index. Neither connection creates collections, changes indexes or grants permissions. The older lower-level mongoImageReviewPort remains an adapter used by existing tests, not a schema-validation entry point.

The private asset store is independent. Reads use the same exclusive on-disk quota lock as maintenance and ingestion. Physical deletion is by the existing isolated sweeper, never by a Mongo trigger. No draft or approval extends asset lifetime. Future publication claims need a separate retention/claim contract before enabling submission.

## Isolated CI acceptance

test/mongo-image-review.integration.ts connects only to the dedicated local CI container on 127.0.0.1:27017 with explicit SMM_MONGO_INTEGRATION=1. It generates a random smm_ci_image_<uuid> database, creates the two collections/index, and removes only that disposable database at the end. No environment URI, real account, production password or LinkedIn client is accepted. Do not execute this opt-in against a shared or production Mongo instance.

Coverage includes missing/incorrect/partial/competing TTL, unexpected TTL on the evidence ledger, collection mismatch, two actual Mongo clients, the real review composition with SDK in-memory transport, synthetic normalized bytes stored in the private filesystem, two independent owner sessions, one evidence record and rejection of repeated confirmation, exact image digest, live draft preservation, application-level expiry before database deletion, asset sweep and real Mongo TTL monitor deletion without manually deleting the expired draft or changing Mongo server parameters. The evidence remains readable with executionEligible=false.

The TTL observation is bounded in the test. This is not a guaranteed production deletion SLA. A host failure, database backlog or disabled TTL monitor may delay physical deletion. Mongo TTL is not secure erasure; consider snapshots, journals, replica storage, backups, logs and retained evidence in the privacy policy.

## Provisioning plan — not an executable authorization

The future deployment should use a dedicated image-review database on the private SMM Mongo instance, separate from text drafts, approval ledger and publication claims. A proposed database name is smm_owner_image_review (to be confirmed during release review). An independently authorized administrator must establish the two collections and exact index definitions before runtime startup, inspect the default unique _id indexes and verify the collection options, backup scope and retention policies.

Use a dedicated runtime principal with a collection-scoped custom role: find, insert and listIndexes on image_draft_previews and image_review_ledger only. No broad readWrite role, update, delete, drop, createIndex, admin or execution claim privileges. Credentials and connection settings stay in owner-only server configuration. Confirm the permitted Mongo endpoint and exact database/user binding independently before runtime wiring. Authentication and least-privilege denial tests with an authenticated isolated Mongo instance remain a release gate; the ordinary CI service is not an authentication certification.

A separate administrator-controlled retention policy for review evidence is required before real data is accepted. The non-expiring candidate ledger must not be interpreted as permission to retain personal data forever. Do not modify real roots or existing text collections, provision production credentials, or enable public draft/owner routes from this PR alone.


## Authenticated least-privilege CI candidate — 2026-12-05

The HTTPS browser diagnostic correction 0c8ed9a5b780c4f4bcd71de9a6369dfadd9f69da passed CI run 47552421302: 153 general + 3 SDK/gateway + 1 real Chrome HTTPS + 9 existing Mongo + 2 image Mongo tests (168 total), physical TTL observed, core/media successful and npm audit reporting 0 vulnerabilities. This establishes synthetic local HTTPS form behavior, not live proxy or production readiness.

A separate mongo-image-auth job now launches a disposable Mongo 8.0 container (same version family as the ordinary CI service), publishes only 127.0.0.1:27019 and uses fresh random administrator and runtime fixture passwords. The job removes the container and temporary credential file on exit. The test refuses execution without the explicit GitHub-hosted CI opt-in and accepts no configurable Mongo URI. There is no production deployment or provisioning.

test/mongo-image-auth.integration.mjs provisions only randomly named synthetic databases. It checks SCRAM-SHA-256 authentication, rejection of anonymous and incorrect-password requests, effective privileges of the two runtime connections, actual immutable draft insert/read and exclusive evidence insert/read. The custom role has exactly find, insert and listIndexes on the two image collections, with no inherited roles. The test requires Mongo authorization error 13 for update, delete, index creation/removal, TTL modification, collection/database drop, creation of other collections/users, role escalation and access to unrelated collections/databases. It verifies all protected synthetic records remain intact. CI evidence is pending; these tests do not establish production database configuration, live OAuth, evidence retention policy or protection against a compromised runtime that already holds insert privileges.

Do not use the test role or fixture credentials on OVH. The runtime provisioning procedure and exact allowed endpoint remain separate release-review items.
