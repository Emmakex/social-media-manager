# Phase 2C — internal publication service and MCP tool contract

Copyright (c) 2026 Eduardo Yauri.

This stacked change depends on the MongoDB storage PR. It adds workspace membership and account authorization checks to the internal service, separates owner UI approval from MCP calls, exposes five transport-neutral tool contracts, and uses mock-only submission. All identity and role/account sources are injected dependencies, not verified production authentication. A receipt is synthetic and not proof of a real post.

The server must derive Context from authenticated sessions and enforce the channel independently; the model cannot supply actorId, workspaceId, channel or approval flags. Never expose approveFromOwnerUi as an MCP tool. Owner UI approval must be separately authenticated and protected against CSRF, replay and session confusion. Real account registry, OAuth, durable identity and audit, official MCP SDK transport, and safe worker/reconciliation remain outstanding. Account revocation races and crash reconciliation require dedicated production tests. No network listener, live provider, credentials or deployment here.

New service tests use a stub store. They exercise argument injection, forbidden approval, exact hash, account scope, disabled account and uncertain receipt persistence. The stacked branch is not certified until both its unit tests and parent real MongoDB integration pass. Full static typecheck and dependency lock remain pending.

CI note: main's Core CI run 46934440416 succeeded; it is not evidence for the MongoDB or service branches.
