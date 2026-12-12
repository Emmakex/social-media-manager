# Native LinkedIn video — offline contract slice 1

Issue #53. Existing production v0.2.0 remains unchanged.

Official reference: https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/videos-api?view=li-lms-2026-09 and https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/posts-api?view=li-lms-2026-09 . Reviewed indexed documentation examples 2026-12-12; full page retrieval was unavailable. The 202610 header is a candidate inherited from the working image API, not proof of video entitlement.

Initialize with personal owner, file length and no separate caption/thumbnail. Parse expiring provider-issued HTTPS capabilities and contiguous inclusive byte ranges. Prepare each PUT as an exact byte slice. Finalize only after a complete ordered list of successful observations with part IDs derived from ETags. Classify availability only for exact owner and video. Local restrictions (20 MiB, 4 MiB per part, 64 parts, exact upload host, ordered unique URLs, accepted 200/201 status) are deliberately conservative candidate policy, not provider guarantees. Verify against actual entitlement and controlled observation before wiring. A rejected legitimate response must not automatically relax policy.

No transport, authentication, Posts request, ingestion tool, FFmpeg or execution authority implemented. The pure helpers do not authenticate observations or bind a durable plan. A future runtime must bind source digest, byte ranges, capability expiry, owner, exact plan, part receipts and readiness to one exclusive claim. Never retry an ambiguous upload or publication automatically. No provider IDs, tokens, URLs or media in logs. No new scopes assumed.

Next: validate actual video attachment reference delivery without download, inspect existing OAuth entitlement and readiness GET permissions, then isolated MP4 worker and exact plan/claim. Reuse existing approval flow, not image-only parser or worker. No paid video generation or deployment.
