# Security and privacy

Copyright (c) 2026 Eduardo Yauri.

This repository is public; do not commit real account IDs, tokens, private personal data, CVs, customer information, production environment files, SSH keys, backup exports or real OAuth response fixtures. Use synthetic fixtures only.

All production MCP requests require authenticated identity, per-tool authorization and workspace isolation. Use server-side approval records, not an MCP argument such as approved=true. Store provider tokens encrypted with separately managed key material; redact them from logs, errors and responses. Do not expose an unauthenticated write endpoint. Validate tool schemas and constrain provider HTTP destinations. Apply least privilege, rate limits, audit records, deletion/retention policies and credential revocation.

Before live operation: threat model and tests for cross-workspace access, OAuth state replay, plan tampering, duplicate submissions, ambiguous failures and secrets leakage. Review applicable GDPR duties, lawful processing basis and relevant direct marketing rules before processing or contacting leads. Provide privacy notice and deletion/export controls as appropriate. Public business contact information is not blanket permission for automated outreach.

Report vulnerabilities privately through a verified maintainer channel; do not post secret material in public issues. No live publishing or infrastructure changes are authorized by this document.
