# Core development — phase 2a

Run with Node 22.16+ (Node 24 LTS recommended): npm run check && npm test. No npm dependencies, secrets, network calls or live account required. Native TypeScript stripping executes tests but is not a full static type check.

This is an isolated in-memory reference domain, not the production MCP server. Actor IDs are trusted test inputs, not verified identities. The approval method is reserved for a future owner-authenticated UI. It is not a model tool. Concurrent execution protection only covers one plan in one process. It is not durable, and distinct approved plans may publish identical content. Provider receipts are synthetic and never verified.

Remaining gates: pinned dependencies and static typechecking, MongoDB persistence with atomic claims and unique execution IDs, authenticated identity and owner approval surface, MCP SDK transport and per-tool authorization, then official LinkedIn OAuth and provider tests. No production deployment until all security gates pass. CI does not deploy or use provider credentials.
