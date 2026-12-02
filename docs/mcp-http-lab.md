# Phase 2D — official SDK protocol lab

Copyright (c) 2026 Eduardo Yauri.

The laboratory uses the official MCP TypeScript SDK v1.x (pinned 1.32.2) and Zod 4.1.13, stateless Streamable HTTP with a new MCP server per request. It binds to IPv4 loopback on an ephemeral port only. A 256-bit synthetic token is required and compared in constant time; server-provided synthetic identity is not read from tool arguments. Browser Origin headers and unexpected Host headers are rejected. Five tools wrap the existing mock service. There is no approval tool, no live provider, no public network binding, no real account, no deployment.

References:
- https://github.com/modelcontextprotocol/typescript-sdk/tree/v1.x
- https://github.com/modelcontextprotocol/typescript-sdk/blob/v1.x/src/examples/server/simpleStatelessStreamableHttp.ts

Three new tests exercise the official SDK client and HTTP transport, tool discovery, draft/preview calls, HTTP access guards and approval/identity injection. Test fixtures use a stub store. Existing MongoDB integration remains separate. These tests are written but not yet certified. No production authentication is claimed: a local synthetic bearer token is not OAuth and cannot be used to connect ChatGPT remotely. A production listener must have verified token issuer, audience and scope, workspace membership, origin/host policy, TLS, per-tool authorization and independently authenticated owner approval. Add rate and request limits, reconciliation and provider-specific tests before exposing live writes.

## Build gate

Adding the SDK and Zod requires refreshing the previously certified lockfile. CI temporarily installs pinned direct dependencies and captures the resulting public-registry lockfile for review. Verify its digest and registry URLs, commit it, restore npm ci, and rerun full checks before merging. Do not treat the previous green CI on main as certification of this branch. SDK version line chosen for minimal change on Node 22; re-evaluate v2 support before production.

No production data, credentials, or deployment authorized.

## First CI evidence and correction

Run 46959079195 (job 143741633466) installed the SDK dependencies but failed strict typecheck on an implicit any callback and headersTimeout passed in unsupported Node ServerOptions. Tests were skipped; no protocol pass is claimed. This follow-up explicitly types the untrusted callback argument as unknown, retains strict validation in dispatch, and assigns headersTimeout on the server instance. The lockfile recovered from the job log matches independently computed SHA-256 dabf24d3f171ff7be20d57b821527a75f9537380db722f39e475564dffb66205. All 110 resolved dependencies have public npm registry URLs and SHA-512 integrity entries; pinned direct versions match package.json. Restored npm ci. Full CI still required before merge. No dependency vulnerability audit or production readiness claimed.

## Second CI evidence and Host test correction

Run 46962093568 (job 143752706660) passed npm ci, strict typecheck and syntax checks. The SDK discovery/draft/preview and approval/identity tests passed; the HTTP guard test failed at line 55 (expected 403, received 415) while trying to override Host with fetch. 21/22 unit tests passed; real MongoDB integration was skipped after the failure. The 415 result is consistent with the normal Host reaching content-type validation; the test did not establish the on-wire Host. This patch replaces that assertion with Node's HTTP request client, explicitly sends Host and a JSON body, asserts 403 for the wrong Host, and includes a correct-Host control. The server guard is unchanged. Pending full CI; no claim that the new test has passed.
