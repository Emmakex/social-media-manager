# LinkedIn personal single-image publishing — phase 9 workstream

## Phase 8 deployment evidence (2026-12-04)

Operator output for release d11383759ae2ee13ead4abbea107c2d2bf79d299 recorded 89/89 unit tests, active service, new execution epoch, canonical ChatGPT review redirect, rejection of unknown parameters and unauthenticated MCP access, and no new publication. A transient 502 during restart cleared. Subsequent MCP receipt lookup retained accepted, verified false, reconciliationRequired false. The owner previously confirmed visible publication. No private deployment paths or IDs are included.

This workstream numbering follows the current production delivery sequence; it refines the media gate in the original roadmap, not a claim that the original career/business/scheduling gates are completed.

## Scope and provider compatibility

First increment: one static JPEG or PNG and optional accessibility alt text with personal LinkedIn commentary. Keep text-only production contracts unchanged. No video, multi-image, organization accounts, scheduling, paid services or new OAuth grants in this increment.

Current text adapter uses the documented self-service Share on LinkedIn v2 ugcPosts flow. Evaluate the matching assets registration and image upload flow against existing app product access first. LinkedIn also documents versioned REST Images and Posts APIs; their availability to this app is not yet demonstrated. Select one supported transport after explicit compatibility evidence; never fall back automatically across providers or API families. w_member_social is a write permission, not assurance of read-back access.

Official references:
- https://learn.microsoft.com/en-us/linkedin/consumer/integrations/self-serve/share-on-linkedin
- https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/images-api
- https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/posts-api

## Private ingestion and immutable approval

- Prefer an authenticated owner upload of bytes to a private OVH store; do not assume ChatGPT exposes generated attachment bytes to this MCP. Later evaluate an authorized attachment bridge with short-lived capabilities. No arbitrary remote URL retrieval or publicly accessible storage.
- Proposed conservative initial limits: 5 MiB, 16 megapixels, one static JPEG/PNG. Check signatures and fully decode in a bounded isolated process, reject malformed or animated files, strip metadata by controlled normalization, and bind the actual final image bytes with SHA-256. Select and audit decoder dependencies before implementation.
- Use workspace-bound opaque asset IDs, private permissions, retention/cleanup and authenticated preview of the same normalized bytes. Never put base64 or image bytes into public repo, tool logs or permanent receipt.
- Add a versioned immutable media plan covering text, image digest, length, format, alt text, owner/account, visibility, expiry and schema version. Never reinterpret or invalidate old text receipts by changing their hash schema.
- Review exact image and text together in owner browser, with accessible alt text, existing independent login and single-use CSRF challenge. Verify digest again immediately before claiming and submitting. Any change requires new review.

## Submission and failure handling

Keep new execution disabled until separate production approval. A durable exclusive claim precedes all external writes. Reverify owner credentials, expiry and image integrity. Register upload with LinkedIn, validate the returned official HTTPS upload destination against the chosen documented contract, prevent redirects and credential forwarding to untrusted hosts, upload exact bytes, persist bounded progress metadata, and send at most one final create-post request. Do not retry unknown outcomes or silently publish text without the approved image. Define orphan asset reconciliation and cleanup; retain receipt metadata separately from transient image data.

## Delivery gates

1. Confirm official API contract and current app capability without posting.
2. Build offline asset validation/storage and versioned hash; test corruption, limits, authorization, cleanup and races.
3. Build mocked upload transport; test URL validation, errors, no fallback, expiry, concurrent claims and uncertain final outcome.
4. Add private owner preview and gated MCP tools, test exact image binding and text compatibility.
5. CI plus isolated integration; validate actual image transfer route and data retention.
6. Controlled production pilot only with new explicit approval, one image post, receipt and owner visual confirmation.

Current status: design only. No image transport, grants, new public tools or production change authorized by this document.


## 2026-12-09 — real pilot accepted, general integration candidate
IMAGE-POST-01 on 74fee097d168a1061c412239c983cdf6d6934f3b returned HTTP 201 with a valid private post URN after exact identity and fresh AVAILABLE GET. The four asset journals and two readiness journals, vault digests and selected production service snapshot remained unchanged. Owner visual reconciliation is still pending; acceptance is not render verification. REST 202610 is the observed compatible API for this application/account; no new grant was used.

The general MCP must not reuse the synthetic pilot's fixed asset or special single-use directories. Existing offline review composition already joins the private quota store, immutable image plan and independent owner review. Existing legacy simulation remains isolated and unchanged. New approved-image sequence builds the proven REST 202610 initialize, opaque issued capability PUT, exact-image GET and Posts request for any previously normalized, digest-bound JPEG/PNG plan. It freezes request inputs and accepted observations, enforces ordering and fresh readiness, and exposes no Authorization header, network or execution permission. Tests use synthetic bytes, not a decoder or provider. The sequence is not a durable claim or trusted transport. Next: connect it to a new persistent per-plan execution ledger and independent explicit execution grant; authenticate provider observations in a closed transport; connect only reviewed MCP resource and owner web paths. Do not mount the offline sequence as a publishing tool. Preserve existing text modes and review-only scope separation. No provider request, merge, production deployment or new scope in this increment.


### General execution persistence candidate
A distinct image_execution_claims Mongo collection (not provisioned or mounted) uses unique plan _id, majority+journal writes, exact-record compare-and-set transitions, no TTL and no reset/reclaim. A trusted independent owner execution grant must bind current epoch, plan/account, reviewed content digest and short expiry; the existing review-only receipt is insufficient. New external stages require unexpired grant and posting requires availability observed within 30 seconds. Persist known provider identifiers privately, even if a response arrives after expiry; expose redacted receipt flags only. Unknown or unfinished claims block another attempt. The ledger validates state and binding but does not authenticate provider observations, issue grants or implement transport. Future runtime must enforce current owner authority and exact normalized bytes before every external operation. Synthetic port tests exercise concurrent claims, CAS, invalid binding, expiry and uncertain acknowledgement; actual Mongo persistence, grant issuer and runtime wiring remain pending. No production collection, permissions or provider operation changed.


### General authenticated execution candidate
The unmounted approved-image HTTPS session now reuses the proven direct TLS exchange and immutable REST sequence for arbitrary normalized plan-bound JPEG/PNG bytes. Only fixed methods are exposed: verify identity, register, upload, availability, post. Identity is reverified before registration, upload and fresh readiness; exact enrollment and authority are reloaded at each durable checkpoint by the coordinator. The exact provider-issued capability is used only in memory. An invalid capability with a valid returned image URN can be recorded privately before stopping. External starts require a persisted per-plan claim and transition; any unconfirmed result stops, without replay or fallback. A single readiness GET after upload can return PROCESSING; this increment deliberately stops for manual reconciliation, not automatic polling. A future separate bounded readiness continuation needs an explicit design before reliable production use. Provider receipt is private and acceptance is not render verification. No trusted production resolver, grant issuer, MCP tool, Mongo provisioning or deployment yet. Synthetic tests and CI pending.


### 9.7.3 — owner authority and isolated execution MCP
The new execution authority requires retained review evidence, private normalized bytes, exact account and a current operator-controlled epoch. A distinct owner UI challenge binds execution purpose, plan digest and epoch; ordinary review CSRF cannot issue a grant. The owner explicitly authorizes one public publication and the grant is inserted once per plan, majority+journal, without TTL/reset. The separate execution SDK exposes social_apply_image_publish (read/draft/apply) and social_get_image_execution_receipt (read), distinct from review receipts. It rejects foreign owner/workspace, duplicate/unknown scopes and tool-supplied grants. Per-request fresh OAuth authorization is required again by the resolver at each checkpoint. The private composition uses the fixed HTTPS session and current enrollment, not an injected transport. Existing text and review-only modes stay unchanged. No HTTP owner execution route, production OAuth configuration, active epoch source, database provisioning or public listener is enabled by this increment. A trusted HTTP adapter and separate resource policy must be reviewed before deployment. No live call. CI pending.


### 9.7.3 — isolated OAuth and owner web boundary
Prior authority/SDK CI passed. New distinct execution OAuth wrapper requires exact configured issuer, resource audience, client and owner binding, accepts only the existing read/draft/apply scope family and maps only the two execution tools. Separate owner execution web routes and cookie handle login, exact-content review and explicit authorization, not posting. The private boundary re-introspects the immutable per-request bearer; the gate reader accepts only canonical owner-private short-lived execution epoch configuration and defaults to disabled. No public listener, proxy route, issuer/client registration, gate creation or database provisioning is included. Tests use synthetic claims and isolated filesystem/browser-boundary fixtures. General PROCESSING continuation, actual Mongo integration and final unified gateway integration remain release blockers. No new provider calls or deployment.


### Bounded readiness and real Mongo execution certification candidate
The previous owner web test failed TypeScript because its mock review response lacked the real security header contract; corrected to use IMAGE_REVIEW_HEADERS. General execution now allows at most three exact versioned image GETs, at least two seconds apart following an authenticated matching PROCESSING or WAITING_UPLOAD status. Every check is durably counted, re-verifies identity and current authority, and uses the same registered image; no write retry, no background task or replay after crash. Unknown, rejected, expired or still-pending final checks stop for reconciliation. Added real Mongo CI fixture for independent grant and claim uniqueness across two connections, CAS, persisted readiness count, redacted receipt and forbidden TTL. CI pending; no public gateway wiring or production activation in this commit.


### Unified private multimedia composition candidate
A dedicated multimedia resource exposes six existing tool contracts on one SDK server: ingest, draft, preview, review receipt, apply and execution receipt. A new exact-client/audience/owner policy validates the existing scope family including separately granted media ingestion; media permission is never translated into apply authority. Legacy policies and isolated builders retain their original semantics. Request-local fresh authorization is projected narrowly for each subsystem. The private composition shares the existing normalized asset root and quota lock, uses separate owner browser sessions, independent activation gates, Mongo ports and fixed provider transport. No public connection mode, listener, OAuth registration, production grant or new provider call is enabled. Requires CI and HTTP/issuer/DB provisioning review before any deployment; the combined scope family is a design decision for a future dedicated resource, not a change to existing permissions.


### 9.8 — dedicated HTTP ingress candidate
Unified SDK CI run 48373879297 passed. Proposed resource https://multimedia.kairoseth.com/mcp (not provisioned). The separate loopback HTTP adapter validates exact Host, method/path, bounded UTF-8 body, sensitive duplicate headers, stateless JSON-RPC, rejects batches and notification tool calls, authenticates the exact tool before SDK dispatch and binds the same request bearer with a connection-liveness guard at later checkpoints. Owner routes are distinct and never accept MCP Authorization; MCP and metadata reject owner cookies. The owner browser origin is explicitly pinned to the proposed host, not request headers. Draft/review results provide exact owner links on that host. Existing text/public listener remains unchanged. Real loopback HTTP/SDK tests use synthetic authority and no provider calls. No DNS, TLS, OAuth registration, public proxy or deployment is included. Before external access: configure and certify a separate issuer/client and callback, least-privilege storage, trusted TLS proxy, private service startup/rollback, and test actual host file reference ingestion. No publication authorization is granted by this change.


### 9.8.2 — private service configuration candidate
Run 48374951715 failed Core typecheck: headersTimeout not in the locked Node ServerOptions type, and default liveness callback inferred () => true. Both corrected without disabling checks. Added fixed candidate multimedia realm smm-multimedia, RP smm-multimedia-chatgpt, dedicated resource introspection client and pinned private issuer TLS endpoint 127.0.0.1:18448 (port availability not yet verified). Runtime loopback candidate 18088, config under ~/.smm-multimedia, canonical mode-0600 JSON and private CA, distinct browser verifier and database credentials. Four exact collection-specific Mongo users in smm_multimedia on existing proposed loopback 27018; only execution role has update; startup checks actual authenticated users/roles/effective privileges, existing indexes, no DDL. These are separate DB permissions within one process, not separate process isolation. No users, roles, realm, callback or credentials generated in production. No startup or proxy registration performed. Next real issuer and authenticated Mongo lab for these exact contracts, OAuth authorization/token routing, then OVH provisioning and rollback. CI pending.


### 9.8.2 — offline package and new database provisioning candidate
Previous runtime CI 48376473082 passed. Added offline package generator requiring the actual exact connector callback, fresh realm/client/owner credentials and separate browser verifiers, owner-private exclusive files and empty media directory. Neither media nor execution gate is created. Keycloak realm import file is preparation only; no issuer start. Added explicit new-only Mongo provisioning using the current private staging administrator file only locally, fixed loopback endpoint, exclusive durable provisioning marker, no existing database/user/role changes and no automatic cleanup/retry on partial failure. Runtime verifies all four exact roles after creation. Authenticated disposable CI test provisions the exact roles and checks cross-collection and destructive-operation denials; package tests verify private modes and credential separation. Read-only OVH preflight script reports proposed port availability, existing Mongo listener/config, normalizer and headroom without credentials. CI pending. Actual callback, realm import, issuer TLS, OAuth routing and OVH operator execution still required. No production writes or publication performed.


### Architecture decision — finish one product
Owner directed one existing MCP, realm, callback and connection; dedicated multimedia host/issuer/runtime proposal is cancelled before deployment. Failed relay increment d158b9f is superseded by this integrated candidate based on certified 0c95d31. The existing public gateway gains explicit --multimedia mode with the existing text tools plus six image tools on one resource. Keep independent media/execute gates, collection-specific DB permissions and owner browser sessions. No new realm/client/domain/port. Local module preparation requires no callback. Rollback uses original --publication mode and release. CI pending; existing Keycloak optional scope support and edge owner routes need validation before switching. No production changes.
