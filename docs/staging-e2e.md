# Phase 3C — complete private staging integration

Copyright (c) 2026 Eduardo Yauri.

PR #10 merged at c6463cb after 46/46 core tests; the exact tested tree is 79a72fac209628568707b9e0eabfead763f92022. Prior isolated Keycloak ingress was validated separately.

This branch extends the disposable hosted-runner issuer lab to start a second authenticated MongoDB container, with an independent database and readWrite user, generated temporary credentials, and loopback port 27018. The existing real issuer login requests both read and draft scopes, not apply. The actual staging executable is launched twice with its private configuration file and the real token is sent to the official MCP client. The test verifies four discoverable tools, unauthorized and invalid-token rejection, create/plan, apply denial, no provider receipt, graceful shutdown, restart, persistent text and matching hash. No actual provider or production network is involved. No OVH changes or public exposure. The existing negative issuer tests still run. All results are pending CI; the image tags are not yet production digest pins. The test does not certify backup, refresh/revocation, browser compatibility, external Caddy routing or load/availability. Temporary lab containers and anonymous volumes are removed on exit; no external data.

Run Core CI on feat/staging-real-e2e and inspect both jobs. If the combined test passes, prepare a bounded private deployment package with production identity ingress, persistent storage, capacity and rollback review before public connection. No incremental paid services authorized.
