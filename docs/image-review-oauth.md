# Image review OAuth resource — isolated candidate

Date: 2026-12-05. Scope: PR #52. No production authorization-server configuration, token issuance, gateway registration or deployment. Review evidence never grants execution.

## Certified baseline

CI run 47553165694 on 890eed25078226c38c001cebb46c2b6a9a034472 passed core, media and authenticated Mongo. The logs show three consecutive REAL_HTTPS_BROWSER_REVIEW_OK_NO_PUBLICATION and BROWSER_FIXTURE_CLEANUP_OK markers, followed by BROWSER_THREE_CONSECUTIVE_CERTIFICATIONS_OK, observed Mongo TTL deletion and npm audit reporting 0 vulnerabilities. This establishes repeatable synthetic browser behavior and cleanup on CI, not permanent activation or target-host TLS certification. The subsequent compatibility-install commit 0d7eea2293e07d152a2e77e6d2024a6b6d1509fd and its successful CI run 47557206397 are preserved. No compatibility script is executed here.

## Candidate policy

The isolated lab uses reserved example.test HTTPS identifiers for a resource audience and issuer, and a distinct synthetic image-review client. It reuses McpResourcePolicy for active-token, expiry, not-before, issuer, strict single audience and binding checks. It additionally requires the explicit synthetic client_id and rejects conflicting azp, missing read scope, duplicate/empty scopes and any scopes other than social:read and social:draft. Only the server-resolved enabled owner/workspace binding is accepted.

The resource supports exactly social_create_image_draft (requires read + draft), social_preview_image_post and social_get_image_receipt (requires read). Tool discovery requires valid read grant. The lab rejects ingestion, text-draft, approval and publication operations. The existing public routing and retained-media compatibility paths are untouched. OAuth scopes do not create an owner browser session.

startImageReviewOAuthLab binds to IPv4 loopback on a random port and integrates the real SDK with the existing offline review composition. It checks Host, rejects Origin/browser cookies, ambiguous headers, transfer encoding, unsupported JSON-RPC requests and oversized bodies. It captures the current request's Authorization header and re-introspects it immediately before the SDK tool callback invokes the service. This does not claim atomic revocation with database writes already in flight; no execution or provider call is possible.

## Tests and remaining gates

test/image-review-oauth.test.ts uses a private synthetic image store, memory draft/review ports, actual HTTP SDK transport and a synthetic introspection adapter. It checks protected resource metadata, missing/inactive/expired/future tokens, issuer/audience/client mismatch, foreign and disabled owner, malformed or mixed scopes, read-only discovery and denial of creation, revocation between HTTP and SDK authorization, forbidden tools, browser cookie rejection, exact digest binding, independent owner review and non-executable receipt. CI results must be verified before claiming certification.

These tests do not issue real OAuth tokens or configure a real issuer. The exact introspection claim shape (including client_id and azp), real confidential-client consent, token acquisition/refresh/revocation, resource metadata and callback, audience isolation from existing grants, TLS ingress, evidence retention and target database/runtime/native dependencies all require separately reviewed integration. A separate audience and client are a laboratory design choice, not a production registration decision. Do not mount the lab in the public gateway or use a real LinkedIn account. No publication.


## Actual issuer laboratory candidate — 2026-12-05

CI 47557819536 on 2b0fbdc324541f58c23e3b0bfd724abeb200eab0 completed successfully: 157 general tests, 3 SDK/gateway, three Chrome runs, 9 existing Mongo and 2 image Mongo tests, separate authenticated Mongo job and Media passed. The isolated review OAuth synthetic test emitted IMAGE_REVIEW_OAUTH_RESOURCE_ISOLATION_OK_NO_PUBLICATION and npm audit reported zero vulnerabilities.

The new image-review-issuer CI job uses a dedicated disposable Keycloak 26.8.2 container, bound only to IPv4 loopback, with the existing resource-indicators feature and a fresh TLS certificate. The exact local issuer https://localhost:18443/realms/smm-review is enabled in the review policy only through an explicit CI-only guarded option. No production issuer or claim rewriting is accepted. A generated realm contains one synthetic owner, two distinct confidential PKCE clients and a resource client for introspection. All secrets are generated for the fixture; the only ChatGPT-shaped callback is inspected without following it. Tokens pass to the Node check through private stdin.

The candidate exercises wrong PKCE and client-secret rejection, authorization-code issuance with read and read/draft grants, another real client's token for the same audience, refresh, original unmodified introspection claims, actual loopback review SDK requests and the independent synthetic owner approval. It revokes the refreshed session and requires both refresh rejection and inactive access-token introspection. No provider calls, public registration, live OAuth credentials or production access. This job is not yet certified until the actual CI run passes; if the real issuer's claim shape or revocation behavior differs, record that discrepancy rather than relaxing policy. The direct Keycloak fixture does not test the public reverse proxy, real ChatGPT callback or interactive user consent UI.
