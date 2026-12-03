# Phase 3J — confidential OAuth client compatibility

Copyright (c) 2026 Eduardo Yauri.

The owner confirmed that the custom MCP UI offers user-defined OAuth credentials, client_secret_basic and manual endpoint settings. A connector-specific callback was supplied privately and supersedes the generic callback. Never put that connector-specific value into this public repository. The fixture uses a fabricated callback path on the same origin; the HTTP harness inspects the redirect without contacting ChatGPT.

This branch tests the confidential client smm-chatgpt with a generated secret, exact redirect allowlist, S256, no direct grants/service account/implicit flow, only social:read, strict audience/issuer/subject policy, and a real status-only MCP call. It additionally tests incorrect client secret and refresh using client_secret_basic. The original draft-only test remains separate. No real credentials, production realm import, public ingress or OVH mutation. Test results are pending. Refresh, revocation behavior, browser assets, owner identity provisioning and public routing need separate verification before any public deployment; this is not yet a working ChatGPT connector. The production realm will use the actual supplied exact callback, never a wildcard or the fixture. The installed smm-lab realm remains unchanged.
