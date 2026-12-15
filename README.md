# Kairoseth Social Media Manager

<!-- emmakex-portfolio-overview:v1 -->
> **EN:** Self-hosted social publishing with official OAuth, MCP, owner approval and provider receipts.
>
> **ES:** Publicación social autogestionada mediante OAuth oficial, MCP, aprobación del propietario y recibos del proveedor.

[Public portfolio](https://github.com/Emmakex/Emmakex/blob/main/docs/PORTFOLIO.md) · [Documentation standard](https://github.com/Emmakex/Emmakex/blob/main/docs/DOCUMENTATION_STANDARD.md)
<!-- /emmakex-portfolio-overview -->


Independent, self-hosted social publishing and professional opportunity platform, controlled through a first-party MCP server.

Copyright (c) 2026 Eduardo Yauri. All rights reserved. See [LICENSE](LICENSE).

## First vertical slice

1. Connect the owner's personal LinkedIn account through official OAuth.
2. Compose a text draft, preview the exact content and destination, approve an immutable publication plan, publish once, retain the provider receipt.
3. Manage career opportunities and commercial leads in separate private workspaces using permitted sources and human-reviewed outreach.

No paid social management subscription is required by design. External API access, usage limits and infrastructure costs are not guaranteed.

## Project documents

- [Architecture](docs/architecture.md)
- [LinkedIn integration](docs/linkedin.md)
- [Security and privacy](SECURITY.md)
- [Roadmap and acceptance gates](docs/roadmap.md)

## Status

LinkedIn personal text publishing: first end-to-end production pilot completed on 2026-12-04 using the ChatGPT MCP connection, separate owner approval and official LinkedIn API. The provider accepted the submission, a subsequent receipt lookup returned the same accepted state, and the owner confirmed visibility on their profile. This is a scoped operational milestone, not an external security certification. See [production pilot evidence and limitations](docs/linkedin-production-pilot.md).

LinkedIn personal single-image publishing: on 2026-12-11, the existing connector received an actual commercial PNG attachment under the explicit two-destination policy, normalized it, created an exact draft, recorded separate review and execution authorization, and received LinkedIn provider acceptance. The durable execution receipt confirmed acceptance and no automatic retry; the owner subsequently confirmed visual display on LinkedIn. Routine publication requires no SSH. The image milestone used gateway source `04914e798c001cecb6ed588adf28488119b91e1e`. Static WebP-to-PNG support was activated on the production worker and validated end to end on 2026-12-11 using a real commercial WebP attachment, one authorized LinkedIn submission, a durable accepted receipt and owner-provided visual confirmation. The provider receipt is not independent automated verification. See [production milestone](docs/linkedin-multimedia-milestone.md), [owner session](docs/shared-owner-session.md) and [routine policy](docs/routine-media-policy.md).

LinkedIn personal single-video publishing: on 2026-12-15, the owner completed the attachment-to-publication workflow through the existing MCP connector, including independent receipt, upload and publication approvals, private MP4 preview, exact caption and title, recovery of the approved hash, one accepted provider submission and an owner-supplied screenshot showing the caption, title and video player. See [v0.3.0 release notes](docs/releases/v0.3.0.md). The screenshot does not establish full playback or the expanded caption. The scope is a single owner and personal LinkedIn account; no external security certification or general availability claim.

Scheduling, multiple-image posts, company pages, additional networks, analytics and commercial opportunity workflows remain outside the validated scope.

Do not store tokens, CVs, personal contact data, prospect records, customer data or deployment secrets in this public repository.
