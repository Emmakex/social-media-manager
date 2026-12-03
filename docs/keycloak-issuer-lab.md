# Phase 2H — real issuer compatibility gate

Copyright (c) 2026 Eduardo Yauri.

Keycloak 26.8.2 is a candidate, not an approved production identity service. Official documentation: https://www.keycloak.org/downloads.html and https://www.keycloak.org/securing-apps/mcp-authz-server. Resource indicators are experimental; this lab deliberately enables them and uses a pre-registered public PKCE client, not dynamic registration or CIMD. The image tag is fixed by version, not digest. No external subscription.

The separate Core CI issuer-lab job runs on the feature branch only, with a disposable Docker instance on a GitHub-hosted runner, a generated one-day TLS certificate and randomly generated synthetic credentials. Only the loopback HTTPS port is published. The script refuses other environments, uses isolated temporary data, removes its container and files, and does not print tokens. It does not configure or use OVH or LinkedIn.

Tests: actual login and authorization-code exchange with S256, authenticated introspection via the existing TypeScript adapter, strict resource policy acceptance and read-only scope, rejection of incorrect PKCE verifier, wrong exchange resource and unknown authorization resource. All checks must pass without weakening the policy. A failure is an interoperability finding, not permission to bypass resource binding. This is a new unexecuted lab and may require adjustments to issuer-specific configuration or login form handling. Revocation, durable binding, client registration with ChatGPT, real domain TLS, production storage, backup and operations remain separate gates. Never use start-dev or temporary credentials in production.

Run Core CI on feat/keycloak-issuer-lab; review both core and issuer-lab jobs. No merge or deployment based on the earlier 40-test CI alone.

## First real issuer run — 2026-12-03

Run 47093535255: core 40/40 passed; Keycloak startup, TLS discovery and S256 login/code exchange succeeded. Introspection returned active=false and the strict resource policy denied access. The remaining issuer assertions did not run. Since Keycloak 26.6.2, introspection checks whether the authenticated client is in the token audience (https://www.keycloak.org/docs/26.8.1/server_admin/). Resource indicators emit the resource URL as audience; the original confidential client ID was a short identifier. This is the leading hypothesis, not a confirmed root cause.

Correction: use the exact resource URL as the confidential client ID and keep resource_url identical. The audience mapper targets that same client. Do not enable the compatibility option that bypasses audience checks; do not modify the resource policy. Add an unrelated confidential client negative test and redacted boolean JWT diagnostics (unverified, not authorization evidence). All changes are confined to the disposable lab. Re-run both jobs before deciding issuer compatibility.

## Second issuer run — 2026-12-03

Run 47095550608: core 40/40 passed again. The real introspection response now reports active=true with matching issuer and exact resource audience, expiry and scope; subject is absent. This confirms the prior audience correction. The strict policy denied access; subsequent negative checks did not execute.

Keycloak's upgrading guide and mapper reference (https://www.keycloak.org/docs/latest/upgrading/index.html and https://www.keycloak.org/admin-api/protocol-mappers) document the oidc-sub-mapper normally supplied by the basic default client scope. The lab explicitly removed default scopes. Add only this mapper directly to the authorization client, enabling access-token and introspection claims without adding unrelated profile data. Assign the synthetic user a generated UUID during realm import, pass that expected subject privately to the policy check and bind only that preconfigured identity, never an identity learned from an incoming token. Add rejection of an unmapped subject using the real introspection adapter. Keep strict audience, issuer, expiration, and scope policy unchanged. No production service or data touched. Full CI is required to confirm mapper behavior and remaining negative assertions.

## Third issuer run — 2026-12-03

Run 47097760577: all 40 core tests passed. Real introspection now returns every required claim, including the independently prebound subject. Unmapped identity, unrelated confidential client, missing apply scope, wrong PKCE verifier and wrong token-exchange resource were rejected. Only the unknown authorization-resource test failed: the original harness did not record the HTTP status or distinguish an issuer-rendered resource error from a login page. No evidence yet that Keycloak issued a code for an unknown resource.

Update the test to request query response mode, recognize the explicit RFC 8707 invalid_target error with matching state or a specific Keycloak HTTP 400 resource-error page (documented ERROR_INVALID_RESOURCE in https://www.keycloak.org/docs-api/latest/javadocs/constant-values.html), and finish synthetic login if the issuer defers validation. Any authorization code for the unknown resource remains a hard failure. Record only status and redacted booleans, not response bodies, codes, tokens or secrets. No production authorization policy changes. Both jobs must pass before merge.
