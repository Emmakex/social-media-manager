# Phase 2H — real issuer compatibility gate

Copyright (c) 2026 Eduardo Yauri.

Keycloak 26.8.2 is a candidate, not an approved production identity service. Official documentation: https://www.keycloak.org/downloads.html and https://www.keycloak.org/securing-apps/mcp-authz-server. Resource indicators are experimental; this lab deliberately enables them and uses a pre-registered public PKCE client, not dynamic registration or CIMD. The image tag is fixed by version, not digest. No external subscription.

The separate Core CI issuer-lab job runs on the feature branch only, with a disposable Docker instance on a GitHub-hosted runner, a generated one-day TLS certificate and randomly generated synthetic credentials. Only the loopback HTTPS port is published. The script refuses other environments, uses isolated temporary data, removes its container and files, and does not print tokens. It does not configure or use OVH or LinkedIn.

Tests: actual login and authorization-code exchange with S256, authenticated introspection via the existing TypeScript adapter, strict resource policy acceptance and read-only scope, rejection of incorrect PKCE verifier, wrong exchange resource and unknown authorization resource. All checks must pass without weakening the policy. A failure is an interoperability finding, not permission to bypass resource binding. This is a new unexecuted lab and may require adjustments to issuer-specific configuration or login form handling. Revocation, durable binding, client registration with ChatGPT, real domain TLS, production storage, backup and operations remain separate gates. Never use start-dev or temporary credentials in production.

Run Core CI on feat/keycloak-issuer-lab; review both core and issuer-lab jobs. No merge or deployment based on the earlier 40-test CI alone.
