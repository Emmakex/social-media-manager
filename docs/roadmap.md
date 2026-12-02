# Delivery gates

- Phase 0 — complete: repository and Eduardo Yauri reserved-rights notice.
- Phase 1 — architecture baseline: scope, security boundaries, official LinkedIn capability contract, acceptance gates.
- Phase 2 — implement/test core and MCP: reproducible install, mock provider, authenticated tools, durable approval and receipt lifecycle, negative security tests; no live writes.
- Phase 3 — LinkedIn personal: configure developer app, isolated HTTPS environment, OAuth callback, consent, real identity and scopes; one explicitly approved text publication with provider receipt and manual/authorized read-back.
- Phase 4 — career: authorized sources, CV fit, application tracker; no autonomous applications.
- Phase 5 — business: lead pipeline, research, message drafts, lawful outreach; no automatic invitations or unsolicited messages.
- Phase 6 — scheduling and media: durable jobs, timezone, cancellation, reconciliation; verify provider media permissions.
- Phase 7 — Meta: Facebook Pages and professional Instagram, official app permissions.
- Phase 8 — LinkedIn organizations: roles and product approvals.
- Phase 9 — YouTube and other providers: capability and pricing reviews.
- Phase 10 — accessible premium UX and privacy controls.
- Phase 11 — version 1.0.0: release audit, dependency/license inventory, recovery and operational documentation.

Every gate requires actual evidence; mocks are not production proof. Default no incremental paid subscriptions; any paid service or change to production capacity requires separate approval. Keep CI minimal and do not deploy automatically from public PRs.
