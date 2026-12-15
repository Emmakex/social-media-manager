# Owner video review (unmounted candidate)

The coordinator reuses the shared owner session with a distinct video-review challenge. It loads a server-owned plan and a trusted completed upload receipt, resolves identity independently, checks exact wire commentary and media binding, and records review evidence only after a one-use challenge. The review hash covers the plan hash, provider request body, part count and provider version. Text or provider-video changes invalidate the challenge.

No HTTP route, MCP tool, provider call, database adapter or execution grant is added. A separate durable video-review collection with unique plan ID and majority-acknowledged writes, trusted receipt source, actual browser rendering (including safe media preview), and separate explicit execution authorization remain mandatory. Never use review evidence as publication authority. No repeat submission of the already published Escenora original.
