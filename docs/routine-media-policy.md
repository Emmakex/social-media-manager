# Routine integrated media policy

This candidate removes routine SSH actions, not owner consent. The existing private multimedia directory contains a single operator-created routine-media.json (0600, regular single-link file; directory 0700). It has exact canonical JSON fields:

```json
{"mode":"owner-confirmed-media-v1","epoch":"<fresh 64 lower-case hex characters>","host":"oaisdmntprnortheu.blob.core.windows.net","ingestionEnabled":true,"executionEnabled":true}
```

This is a deployment prerequisite, not a new secret or a new connection. Use a fresh random epoch on every policy replacement or reactivation. Remove the file or disable the relevant flag to stop new work and invalidate authority at the next checkpoint. Never restore an old epoch. No network or browser route can create or change this file.

The integrated mode has no fallback to the old temporary media-ingestion.json or image-execution.json. Existing legacy standalone modes still use their own temporary gates. Close old gate files before deployment and preserve rollback evidence privately; do not renew them during normal operation.

Ingestion still requires fresh exact owner OAuth with social:media:ingest, a real attached file reference, exact approved host, HTTPS/DNS validation, normalization socket, size/pixel/quota limits and private TTL. Each call has a fixed 120-second deadline. The policy is re-read at every existing checkpoint, and a change or an observed invalidation prevents continuing.

Execution still requires the separate owner review and explicit per-plan authorization, unchanged exact content/account/hash, fresh OAuth social:apply, a durable one-use grant bounded by ten minutes and draft expiry, an exclusive durable claim, and the original provider sequence. The execution epoch is process-local, derived from the operator epoch and an in-memory boot nonce. Restart invalidates outstanding grants. Revocation is checked before each external stage; it cannot undo an already accepted provider request. No automatic retries. A browser page may record authorization but cannot publish.

Deployment must validate CI and an isolated end-to-end synthetic smoke (including policy absence, disabling, cross-action challenge, grant expiry and no provider calls), then confirm one session in the actual browser. No new LinkedIn publication is needed just to certify this change. Production is unchanged until an explicit operator deployment.

## Explicit two-destination candidate (v2)
The v1 policy remains valid and authorizes only its original exact destination. To enable the second reviewed destination, a local operator must explicitly replace v1 with v2 (`mode: owner-confirmed-media-v2`, `hosts` containing the two compiled exact names in order instead of `host`, same epoch and boolean fields; rotate epoch on migration). No wildcard, discovery-based auto-trust, redirect, credential logging, or publication grant is introduced. Only the selected exact host is passed to the existing DNS-pinned HTTPS retriever; policy changes invalidate in-flight requests. Observed hostname is not proof of provenance. Verify ownership and approve the exact destination before migration. Roll back by restoring v1 with original permissions. Worker is independent; do not activate WebP until its separate native review and recertification.

## Opt-in reference-only image diagnostic candidate

For a separately authorized, temporary operator diagnostic, setting `SMM_MEDIA_REFERENCE_ONLY=1` in the gateway process environment makes the existing image ingestion tool fail closed at TARGET after the normal owner/OAuth and local media policy checks. It reports at most a syntactically valid canonical HTTPS DNS hostname to the private operator journal (`MEDIA_TARGET_DIAGNOSTIC_HOST`) and a fixed `REFERENCE_ONLY` reason, including for previously allowed hosts. No URL, path, query, credentials, file identifier, filename or bytes are logged. No DNS resolution, HTTP retrieval, normalization, storage, or asset receipt takes place. No new tool or grant, no new allowlisted host. This diagnostic is not evidence of origin or authority to retrieve. Only the local operator may activate a time-bounded window, coordinate one explicitly requested attached-image diagnostic, then remove the override and restore the original process. Default behavior is unchanged when the variable is absent. This only disables image intake; no other capability is authorized by the flag. Candidate only until reviewed CI and explicit operator deployment.

## Explicit three-destination candidate (v3, images only)

The owner-approved reference-only pilot observed `sdmntprnortheu.oaiusercontent.com` without retrieving any bytes. OpenAI's [network recommendations](https://help.openai.com/en/articles/9247338-network-recommendations-for-chatgpt-errors-on-web-and-apps) identify the parent domain as used by ChatGPT; this does not authenticate any individual URL. v3 is an explicit local-operator migration of the existing private image policy, not a discovery-based grant:

```json
{"mode":"owner-confirmed-media-v3","epoch":"<fresh 64 lower-case hex characters>","hosts":["oaisdmntprnortheu.blob.core.windows.net","oaisdmntprukwest.blob.core.windows.net","sdmntprnortheu.oaiusercontent.com"],"ingestionEnabled":true,"executionEnabled":true}
```

The example shows the exact ordered ceiling; preserve the operator's prior boolean flags rather than enabling a disabled capability. v1 and v2 remain unchanged; the third host is rejected by their parser, by non-v3 image policies, and by the independent video policy and video transport. No wildcard, other region, suffix match, redirect, automatic fallback, new OAuth scope, provider credential, or publication grant is introduced. Existing HTTPS certificate/hostname verification, DNS pinning to public IPv4, request limits, response MIME/signature checks, normalization, storage limits and owner approvals remain unchanged. The owner must independently approve migration after CI and an OVH DNS/TLS preflight with no file download. Replace the private canonical policy atomically with a fresh epoch only when the reviewed runtime is active; a rollback to v2 uses a fresh epoch and original flags. No production change or real attachment retrieval is implied by this candidate.
