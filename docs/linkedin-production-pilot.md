# LinkedIn personal text production pilot

Date: 2026-12-04. Scope: a single owner-authorized personal LinkedIn text publication through ChatGPT and the self-hosted MCP gateway.

## Recorded evidence

- Deployed release: `3ec388a7de74022dd8e4c8ccd8f26a172586bb9e`.
- Operator terminal output reported 88 passing tests and successful TypeScript typecheck.
- Operator terminal output reported isolated PostgreSQL and MongoDB restoration, restricted execution role verification, public gateway deployment and production rollback test.
- ChatGPT discovered all four real LinkedIn MCP tools after reconnecting.
- The private draft and preview matched, independent browser approval was registered, and receipt lookup reported approved.
- Following an explicit request to publish, one apply call returned accepted with a LinkedIn provider ID. A separate receipt lookup returned the same accepted state and provider ID with reconciliationRequired false.
- The owner confirmed seeing the publication on their LinkedIn profile.

The technical receipt retained verified false: owner confirmation is separate from automated provider read-back. Private draft IDs, plan IDs, provider identifiers, credentials, personal account identifiers and production configuration are intentionally omitted.

## Limitations and follow-up

This is evidence of one successful production workflow, not an external security audit, a general availability guarantee, or proof of autonomous scheduling. The pilot did not certify media, organization pages, additional networks, analytics or multiple accounts. Provider acceptance must not be conflated with independent verification. Never retry unknown/submitting results automatically.

The owner review entry route rejected ChatGPT attribution query parameters. The follow-up change permits only a single exact utm_source=chatgpt.com on the GET review entry route, then redirects to the canonical validated draft/plan URL without issuing a session or approval. POST routes retain exact validation. Unknown parameters and duplicate identifiers remain rejected. The fix requires CI and a separate controlled deployment before it is considered active in production.

## Routine operation

Create a private draft, preview exact content, obtain independent owner approval before expiry, receive explicit publication authorization, submit once, and inspect the durable receipt. If visual verification is required, ask the owner to check the destination. Do not copy deployment secrets into this repository.
