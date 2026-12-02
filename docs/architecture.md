# Architecture baseline — 2026-12-02

## Scope and decisions

Independent product; no changes to Site Manager, Site Architect, IA Empleado or other deployments. Proposed deployment: social.kairoseth.com, isolated OVH service/container and database, subject to resource and DNS verification.

Use Node.js + TypeScript with supported LTS runtime, official MCP SDK, MongoDB for persistent domain state, Next.js for the eventual operator UI. Begin with a modular monolith, not microservices. Use MongoDB durable jobs/leases initially; add Redis/BullMQ only if measured capacity or scheduling requirements justify it. Pin dependencies and review licenses. CI uses a hosted runner, read-only permissions, install/typecheck/test/build, no deployment or live provider access.

## Components and boundaries

- core: workspace/member roles, brand/account registry, drafts, plans, approval, execution, receipts.
- providers/linkedin: OAuth, identity, capability discovery and text publishing; no generic arbitrary URL requests.
- career: user-provided vacancies, authorized job sources, Gmail alerts, CV matching, manual application records.
- business: lawful public company research, first-party contacts, opportunities, proposals and manual outreach.
- mcp: typed tools with authorization on every invocation, authenticated HTTPS, no tokens in output.
- worker: persistent claim/lease, safe retries before submission, no retry after ambiguous external write.
- ui: account setup, accessible preview, approval and activity history.

## Data model

Workspace, Membership, Brand, SocialAccount (provider subject + account type + capability flags + encrypted credential reference), Draft (revision), PublicationPlan (canonical content hash, account ID, actor, scheduled time UTC, expiry, state), Approval (plan hash, approver, time), Job (unique plan ID, lease), Receipt (provider ID, response status, timestamps, verification status), Opportunity and Lead. Keep career and business records separate; scope all reads and writes by workspace.

## MCP first slice

- social_list_accounts / social_get_capabilities: read-only, scoped.
- social_create_draft / social_preview_post: draft only.
- social_plan_publish: resolve account and immutable content snapshot; return expiry, destination and operation summary.
- social_apply_publish: require authenticated owner approval recorded independently of model assertions; atomically consume approval and create unique job.
- social_get_receipt: report provider acceptance separately from read-back verification.
- career_add_opportunity / career_list_opportunities: authorized input only.
- business_add_lead / business_list_leads: authorized input only; no automated messages.

No actual publisher tool may be exposed until authorization, durable state and mock integration tests pass.

## Publication states

draft -> planned -> approved -> queued -> submitting -> accepted -> verified (only if permitted read-back succeeds).
Rejected/expired/cancelled before submission; failed on definite rejection; unknown on ambiguous timeout or lost receipt. Unknown requires manual reconciliation; never blindly resubmit. Approval binds exact text/media, visibility, account and time. Changes invalidate approval. A published post cannot be promised a rollback.

## Deployment

Separate service identity, network boundary, database credentials, storage and backups. HTTPS, health checks, structured redacted logs and explicit deployment gate. OAuth callback and MCP ingress have different authentication requirements. No production changes in phase 1.
