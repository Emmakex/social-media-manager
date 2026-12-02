# Identity provider decision and protected HTTP integration

Copyright (c) 2026 Eduardo Yauri. Decision date: 2026-12-02.

Do not build a new authorization server from scratch. Use an existing self-hosted provider; preserve the separation between MCP authorization and social-network tokens. Initial scope: private owner access and mock data only. No subscription or production deployment authorized.

Reviewed official sources:
- https://developers.openai.com/plugins/build/auth
- https://www.keycloak.org/securing-apps/mcp-authz-server
- https://www.keycloak.org/securing-apps/oidc-layers

Keycloak is a candidate, not an installed or certified issuer. Its MCP guide documents experimental resource-indicators and CIMD features and reports incompatibility with ChatGPT's CIMD metadata format. OpenAI's current guide describes a transitional legacy singular field as well as a plural field; do not assume the documented discrepancy is resolved. For the private MVP, evaluate a pre-registered client with exact callback and S256 first, or DCR if necessary. Verify resource binding in the actual token and the introspection client's eligibility, not just discovery metadata. Do not weaken exact issuer/audience checks to make an issuer work.

Read-only inspection of kairoseth-platform's main tree found no obvious existing OAuth authorization-server implementation by path name. This is not an infrastructure inventory or proof that no issuer exists. Reuse an existing compatible issuer if verified; otherwise isolate the candidate identity service, storage, network and secrets. Confirm VPS capacity and DNS before any deployment.

Acceptance: exact issuer metadata, PKCE S256 (reject missing/wrong verifier), exact callback allowlist, resource binding across authorization and exchange, wrong resource rejected, authenticated introspection with iss/sub/aud/exp/scope and active claims, scope denial and revocation, stable owner mapping, TLS, no public registration beyond reviewed policy. No real tokens or user data in this public repository.

This change connects the previously tested resource policy and SDK transport in a separate loopback-only lab. It exposes metadata and challenges, authenticates every allowed MCP POST, scopes tool calls before SDK dispatch and rejects batches. The SDK server still uses the simulated provider. Three new tests use synthetic introspection responses; no actual issuer or ChatGPT connection is demonstrated. Full CI is pending. Production transport, tool security metadata, proxy hardening, durable binding and independent approval UI remain gates.
