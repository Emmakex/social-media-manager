# Single-image publication simulation — phase 9 review-only laboratory

Date: 2026-12-05. Scope: PR #52. No real provider access, credentials, post creation, production role, public tool, deployment or publication. This is a simulated state machine, not a certified LinkedIn API implementation.

## Baseline

CI run 47559997709 on fb791dbff99c573658b67a78c1e537b926667484 passed all active jobs (Core, Media, authenticated Mongo and image-review-issuer). Actual disposable Keycloak 26.8.2 logs show successful confidential PKCE and refresh, all four unmodified claim checks, review-only SDK access, inactive revoked access token and rejection of the revoked refresh. The exact live ChatGPT callback, user consent, production reverse proxy and target configuration remain outside that evidence.

## Separate simulation authorization and claim

The new simulator is guarded by explicit GitHub-hosted CI opt-in. It uses only a fixed synthetic account and dummy token, a caller-supplied trusted test permit resolver, immutable plan, real private store read and existing review evidence. A review receipt alone never grants even simulation permission. The fixture permit is a separate plan/hash/expiry binding, not a real execution grant or a signed production authorization. No existing public MCP or browser route is changed.

The separate image_simulation_claims collection has an ordinary unique _id (plan ID) and no TTL. The laboratory uses majority+journal writes for exclusive insertion and exact-record compare-and-set transitions. No upsert, claim stealing, deletion or retry path. A duplicate/ambiguous initial insertion never enters transport. A second simulator/connection cannot acquire an existing plan. Its record contains only identifiers, account binding, timestamps, state and hashes; no image bytes, text, ALT, URL or bearer credential. Existing text and image review collections and their limited privileges are unchanged.

States: claimed -> registering -> uploading -> uploaded -> submitting -> simulated. Nonterminal transitions may end in failed or unknown. Every mock operation is preceded by its recorded stage. If a durable transition or final receipt fails, the result is unknown and requires reconciliation; an incomplete record must never be treated as retry authority. A simulated outcome is always executionEligible=false and publicationEnabled=false. The initial CI fixture does not implement a production reconciliation API or actual execution epoch. A real permit, separate claim privileges and retention policy require new design review.

## Closed mock

The previously tested upload candidate is called only with an internal mock fetch implementation. It compares exact registration/upload URLs and verifies the dummy credential, request method, normalized bytes and MIME against the private store. It cannot fall back to global fetch, accept live provider identity or redirect. The final submit step is a mock operation marker, not a LinkedIn post request or a validated wire payload. Simulated faults cover definite rejection and ambiguous timeouts in all three stages. The simulator re-reads the immutable plan, permit, account, evidence and image before registering, uploading and simulated final creation. This checks fresh snapshots, not atomic revocation with in-flight operations.

## Acceptance and release gates

The CI integration uses two actual Mongo clients in the existing disposable runner-only Mongo service, a fresh random synthetic database and private filesystem. It covers separate permit, missing evidence, hash/account/expiry rejection, success, failures/uncertainty at each stage, concurrent unique claims, competing compare-and-set transitions, forbidden TTL, uncertain terminal persistence, revoked permit and replay refusal across connections. Cleanup removes only the generated synthetic database and temporary private directory. No production collection is created. The existing authenticated review-only role must not acquire the new claim collection privileges.

New CI evidence is pending. Before live execution, review the actual provider API contract and app capability, separate real execution authorization with epoch and replay prevention, isolated authenticated claim persistence, coordinated asset lifetime/claims, genuine provider readiness, final post request and receipt validation, orphan and uncertain outcome reconciliation, evidence retention, native/runtime security and target integration. Do not treat this simulator as a publication engine ready to deploy.
