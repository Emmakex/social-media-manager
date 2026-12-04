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

Scheduling, media uploads, company pages, additional networks, analytics and commercial opportunity workflows are not certified by this pilot.

Do not store tokens, CVs, personal contact data, prospect records, customer data or deployment secrets in this public repository.
