# Phase 2E — OAuth resource-server policy

Copyright (c) 2026 Eduardo Yauri.

This branch adds a transport-independent authorization policy for the future HTTPS MCP endpoint. It does not issue access tokens, implement an authorization server, call an identity provider, or replace the certified localhost laboratory. It expects a trusted introspection adapter to authenticate to a selected issuer and return RFC 7662-style claims with explicit iss, aud, sub, exp and scope. No token is forwarded to LinkedIn. Subject mapping is a server-side lookup; tool input cannot choose the actor or workspace. Exact single-resource audience and explicit expiry are intentionally strict local requirements. An issuer that cannot supply these claims must not be used without a reviewed adapter contract.

The policy defines RFC 9728 metadata and HTTP authorization challenge values. It maps all five tool names to three independent scopes. Scope is necessary but not sufficient: the existing publication service must independently enforce membership, account ownership and owner UI approval. No scope can approve publication. Discovery and initialization require a valid mapped identity but no specific tool scope in this design.

References reviewed 2026-12-02:
- https://developers.openai.com/plugins/build/auth
- https://modelcontextprotocol.io/specification/latest/basic/authorization
- https://www.rfc-editor.org/rfc/rfc9728
- https://www.rfc-editor.org/rfc/rfc7662

Six unit tests cover metadata, identity binding, malformed credentials, wrong audience/issuer/expiry, insufficient scope and unavailable/disabled identity. They are newly written; full CI is pending. No new packages, lockfile changes or infrastructure.

Next gates: select and configure an OAuth authorization server supporting the actual ChatGPT client registration path, authorization code with PKCE S256 and resource-bound tokens; implement authenticated introspection with bounded timeouts and revocation semantics; persist subject/workspace mapping; attach policy to real HTTP transport before any tool dispatch, including each member of batch requests if enabled; publish protected-resource metadata, tool security schemes, and challenges; verify end-to-end against the issuer and official client. Use HTTPS and a private owner approval UI with separate authenticated session and CSRF protection. No production listening or LinkedIn authorization before these gates. A token-verifier contract is not a complete OAuth implementation.
