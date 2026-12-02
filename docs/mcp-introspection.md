# Phase 2F — token introspection adapter

Copyright (c) 2026 Eduardo Yauri.

The adapter implements the protected resource's authenticated POST to a fixed server-configured HTTPS introspection endpoint (RFC 7662, section 2.1). Uses client_secret_basic with form encoding of both credentials, a bounded AbortSignal timeout, no redirects, no cache and a 32 KiB response limit including streamed responses. Failures are sanitized and the existing resource policy performs issuer/audience/expiry/scope validation and server-side binding. No request-derived endpoints, token logs, real secrets, external dependency or social provider access. Configuration must come from trusted deployment configuration, never a tool argument. TLS verification remains enabled.

Reference: https://www.rfc-editor.org/rfc/rfc7662.html

Five new tests inject synthetic fetch responses; they test request construction, config and input rejection, sanitized errors, response size bounds and policy integration. They do not prove real network/TLS/timeout behavior or issuer compatibility. CI pending.

Authorization-server selection remains open. Choose a self-hostable issuer supporting MCP client registration/PKCE, resource indicators or equivalent strict audience, authenticated introspection with the required claims, and revocation. Verify actual issuer capabilities and integration before use. Store credentials outside the public repo. Configure fixed trusted endpoints, egress restrictions and issuer timeouts; no live listener yet. Persistent identity mapping, per-request transport authorization, OAuth discovery and owner UI approval are outstanding. No production deployment or real social account authorization.
