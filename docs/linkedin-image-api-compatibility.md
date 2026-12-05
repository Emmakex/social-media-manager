# LinkedIn image API compatibility — offline contract review

Date: 2026-12-05. Scope: PR #52. No real provider requests, credentials, publication, public route or production configuration.

## Verified baseline

CI run 47560654348 on 375bd14d2fedf406e4afcb81eac15db2c57bfe66 passed Core, Media, authenticated Mongo and actual disposable Keycloak. The simulation test emitted IMAGE_SIMULATION_DURABLE_EXCLUSIVE_CLAIMS_AND_NO_REPLAY_OK. Core reported 157 general + 3 SDK/gateway + 3 consecutive browser runs + 9 existing Mongo + 2 image Mongo + 1 durable simulation test. Separate authenticated Mongo passed; npm audit reported zero vulnerabilities. The simulator still contains only closed mocks.

## Documentation review

Official references reviewed 2026-12-05:

- Self-service Share on LinkedIn: https://learn.microsoft.com/en-us/linkedin/consumer/integrations/self-serve/share-on-linkedin
- Assets API (202604 documentation): https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/vector-asset-api?view=li-lms-2026-04
- Images API (202610 documentation): https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/images-api?view=li-lms-2026-10
- Posts API (202609 documentation): https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/posts-api?view=li-lms-2026-09
- Legacy UGC schema: https://learn.microsoft.com/en-us/linkedin/compliance/integrations/shares/ugc-post-api

The self-service guide still describes v2/assets + v2/ugcPosts with w_member_social. Its upload prose says POST while its curl --upload-file example implies PUT; the Assets API explicitly documents PUT, synchronous upload and a 201 example. The current mock upload adapter deliberately accepts only its narrow sync=1 contract. The guide's example uses sync=0; actual app compatibility with the chosen synchronous legacy transport is unverified. The legacy example has media description and title, not a demonstrated personal-image accessibility ALT field. Do not silently substitute description for ALT or discard approved ALT.

The versioned Images + Posts APIs use a different initialization action, asynchronous upload, image URN, availability states and post content.media schema including altText. The Images documentation says w_member_social alone does not permit GET on the versioned Images API. This is a material blocker for our conservative availability gate. Do not infer access from scopes or a successful text pilot. The documented modern API can use older assets in some contexts, but this project deliberately does not convert identifiers or fall back between API families.

## Pure contract candidate

src/providers/linkedin-rest-image-contract.ts is a data-only candidate, not an adapter. It fixes the reviewed documentation version 202610 for fixture requests; actual supported version and entitlement require separate verification. It produces no network calls, Authorization headers, execution permits or live provider receipts. The existing text and legacy upload adapters and simulation state machine remain unchanged.

- Initialize request binds the approved hash and bytes, and derives the same account identity hash from client ID and personal subject as the enrollment reader.
- Initialization response parsing checks the exact image URN, reviewed HTTPS host and image-specific route, asynchronous sync=0 marker and capability expiry. Returned upload URLs are transient secret-bearing capabilities; do not log or persist them. This narrower accepted shape is intentional and may reject other legitimate provider responses until reviewed.
- Availability requires an exact owner and image URN with a successful nonredirected response and AVAILABLE status. Processing, waiting, failed and unverifiable states remain distinct.
- Post fixture construction requires a matching upload binding (plan ID, plan hash, image digest, account, API version and image URN) plus an availability observation no older than 30 seconds, after upload, within plan validity. This freshness threshold is a conservative proposed policy, not a LinkedIn requirement. It preserves exact commentary and ALT. Neither binding nor observations are authenticated by the pure builder; future runtime must supply them from a durable trusted claim and provider transport. No authorization to execute is implied.
- Response fixture classification requires 201 plus a valid post URN for acceptance, keeps verification false, and marks ambiguous outcomes for reconciliation. No retries.

Five unit tests cover the pure request and response contract, including mismatched identity/hash/bytes, URL validation, stale or absent availability, exact commentary and ALT, and ambiguous receipt. New CI must be observed before claiming success. No mock success proves actual app support, rendering behavior, readiness, or access.

## Next release gates

Do not select a production API family until app product permissions, the exact supported endpoint/version and accessibility behavior are established. Review the provider readiness strategy first, including what can be observed with the existing grant; no new OAuth grants or asset creation without separate authorization. Claim-aware retention, separate execution authorization and durable reconciliation are still open. Keep publication disabled.

## Capability inventory and operator evidence — 2026-12-05

CI run 47561240432 on 0e3f63953e09a32e127ab659de0fcdc7c3c7e13f passed all active jobs: 162 general + 3 SDK/gateway + 3 browser + 9 existing Mongo + 2 image Mongo + 1 simulation test, plus independent authenticated Mongo, actual Keycloak and Media. The five pure REST image contract tests passed; npm audit reported zero vulnerabilities. The authenticated public MCP status check separately returned service social-media-manager, mode connection-check, publicationEnabled false; this says nothing about the live LinkedIn app's current permissions.

The new owner-terminal diagnostic scripts/linkedin-media-capability.ts uses the existing private ~/.smm-linkedin-personal enrollment, never changes it and does not load a publishing adapter. Local-only mode reads the stored sealed enrollment without network. Verify-read-only mode requires an interactive owner confirmation and performs only the existing official token-introspection POST and UserInfo GET, with a second explicit fixed-method endpoint allowlist, no redirects and no refresh. It emits only a sanitized capability report with exact enrolled scope names, identity evidence classification, unknown app entitlement and publicationEnabled=false. It never outputs credentials, account identifiers, subject, name, provider response, vault path or token expiry. No provider request has been performed by this change; CI tests use a synthetic sealed enrollment and mock responses.

Before any actual verification, use a reviewed immutable checkout after CI success, not the live runtime working directory. Do not copy credentials, use sudo, pass tokens on command line, or change configuration. The operator may inspect the existing LinkedIn Developer Portal app at https://www.linkedin.com/developers/apps under Products and Auth (approved products and OAuth scope names only). Do not request new products/scopes yet, reveal secrets or share the entire Auth page unredacted. Product approval and current token scopes are distinct evidence; neither proves endpoint-specific write access. In particular, do not probe initializeUpload, registerUpload or post creation to test permissions, and do not query arbitrary fabricated image URNs as a permission test.

The official Images documentation explicitly distinguishes write-only w_member_social on versioned GET from legacy GET behavior. Do not treat legacy GET as an approved mixed-version readiness strategy. Keep both API families unselected until the exact app's entitlement, provider readiness and ALT contract are reviewed. If the app has only Share on LinkedIn and OpenID Connect, request clarification from LinkedIn Developer Support on the supported personal-image upload and post contract, availability/readback and exact accessibility ALT field, without submitting secrets or broadening grants. Any asset-creation test requires separate explicit authorization. CI for the new capability diagnostic remains pending.


## Operator portal evidence — 2026-12-05

The operator provided screenshots of the application's Products and Auth tabs. Recorded observations only, with application identifiers and credentials deliberately omitted:

- Added products: Share on LinkedIn (Default Tier), Sign in with LinkedIn using OpenID Connect (Standard Tier).
- Advertising API and Community Management API appear in the available-products list, not in added products. Do not request either for this personal image use case without evidence of necessity and separate authorization.
- Application-level OAuth scopes displayed: openid, profile, w_member_social, email. The additional available email scope is not required by our service. Keep the existing exact enrollment scope policy (openid, profile, w_member_social); portal scope availability is not token introspection.
- Access-token lifetime configured in the portal: 5,184,000 seconds (60 days); not evidence of remaining lifetime for the existing token.
- The displayed redirect URI is the official LinkedIn Developer Portal OAuth tool callback. No new callback registration is implied.

The screenshots establish the two added products and available app-level scopes, not the actual endpoint entitlement list or live token claims. The Share on LinkedIn self-service documentation describes the personal image share workflow with w_member_social, so Assets/UGC remains the first documented compatibility candidate; no final API selection. Versioned Images GET remains restricted for the current intended scope set, and the legacy accessibility ALT/synchronous upload compatibility remains unresolved. Next collect the existing Share on LinkedIn product's Endpoints view in the portal (only endpoint names/methods, no credentials) and reconcile it with official documentation. If the required readiness and ALT contract remains unclear, seek Developer Support clarification before any asset-creation test. No new grants, callback changes or publication.

CI 47561875919 on 242096b40d19422989040723ca93560f7bccbe6d passed all active jobs, including the three sanitized inventory tests. No real token introspection or LinkedIn provider request was performed by this CI. The optional local diagnostic remains available after immutable checkout review, but is not a substitute for portal endpoint evidence.


## Share on LinkedIn endpoint catalog — operator evidence, 2026-12-05

The operator supplied both pages of the existing Share on LinkedIn product's Endpoints view. Both display Product version 202401. This is a catalog observation, not a live API request or a supported request-header version guarantee.

All displayed operations use w_member_social and Member (3-legged) authorization. The relevant single-image entries are:

- /rest/images: ACTION initializeUpload and BATCH_GET.
- /rest/images/{imageId}: GET and PARTIAL_UPDATE.
- /rest/posts: CREATE.
- /rest/posts/{postUrn}: DELETE and PARTIAL_UPDATE.

The catalog additionally lists document registration, batch read, associatedAccount finder and document GET; video initializeUpload, batch read, finalizeUpload, GET and partial update; and reaction partial update, entity finder and delete. These are observations only, not scope expansion or authorization to implement or invoke these operations. No post GET is displayed in the supplied catalog. No screenshots, application identifiers, token values or secrets are committed.

This evidence changes the preferred investigation path: modern REST Images + Posts now has specific product-catalog evidence, so prioritize that family over legacy Assets/UGC for the existing offline candidate. This supersedes the earlier preference for the legacy candidate, but is not a production selection. The catalog explicitly lists image GET with w_member_social for its selected product version, whereas official Images API documentation for 202610 and 202611 states that w_member_social alone does not permit versioned GET. Preserve both facts; do not conclude that actual current image readback is authorized. The configured enrollment scope set remains unchanged, and the readiness gate stays mandatory.

Official versioning documentation (https://learn.microsoft.com/en-us/linkedin/marketing/versioning?view=li-lms-2026-09) describes 202401 as a deprecated API request-header example. The migration table (https://learn.microsoft.com/en-us/linkedin/marketing/integrations/migrations?view=li-lms-2026-04) lists 202610 as active with sunset October 15, 2027. Do not equate the portal product-version selector with the request header or change the pinned 202610 offline contract based on this screenshot. Next inspect the product-version dropdown and, if available, the 202610 (or newer active) catalog entries for /rest/images, /rest/images/{imageId} and /rest/posts. If only 202401 is available, record that limitation and obtain developer support clarification on current versioned GET for personal images and ALT handling. Official Images API references: https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/images-api?view=li-lms-2026-10 and https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/images-api?view=li-lms-2026-11.

Documentation-only CI 47562344058 on aacf5d39ce63f30f1b959e8ee38afb56c0f63393 passed all active jobs. This change only records new operator evidence and the remaining discrepancy. No provider request, asset creation, scope change, production deployment or publication.


## Product version selector evidence — 2026-12-05

The operator opened the product-version selector. The displayed choices range from 202206 to 202401 inclusive; 202401 is the newest displayed choice, and neither 202610 nor 202611 appears. Do not equate this product catalog selector with actual REST request-header entitlement. No further portal version selection is required. The documented offline 202610 contract remains unchanged. Official migrations currently lists 202610 and 202611 as active; official versioning explicitly uses 202401 as a deprecated header example. References: https://learn.microsoft.com/en-us/linkedin/marketing/integrations/migrations and https://learn.microsoft.com/linkedin/marketing/versioning .

The versioned Images documentation continues to describe w_member_social as write-only for GET and distinguishes legacy GET: https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/images-api?view=li-lms-2026-09 . The portal evidence is insufficient to resolve this difference. Prioritize a written clarification from LinkedIn Developer Support covering (1) Share on LinkedIn Default Tier access to initializeUpload and Posts CREATE for member-owned single images with an active version header such as 202610; (2) supported way to verify AVAILABLE status using the existing member token, including whether the documented legacy GET distinction is applicable; (3) exact ALT support in content.media and whether any additional product is actually necessary. Do not bypass version restrictions, request broader scopes, or create a synthetic asset as a live capability probe without separate approval.

No private identifiers, screenshots or credentials are retained. The next engineering work can proceed with isolated tests for durable execution authorization and claim retention while the provider capability gate stays open. No real provider requests or production changes.


## Developer Support AI response and async upload candidate — 2026-12-05

The operator provided an explicitly AI-generated response from LinkedIn's support experience. It states that Share on LinkedIn supports versioned Images initializeUpload and Posts creation using 202610, that w_member_social is sufficient for personal writes but not versioned image GET, that legacy image GET may be available, and that content.media.altText is supported. This is supporting guidance, not a human app-specific entitlement confirmation or successful live request. No private identifiers, support transcript or credentials are committed.

Cross-check: the official Images API documentation for 202610 (https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/images-api?view=li-lms-2026-10) confirms the versioned GET restriction, legacy GET distinction, asynchronous upload and post media altText example. Its linked Vector Assets documentation describes the image PUT transport and a 201 response (https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/vector-asset-api?view=li-lms-2026-10). Modern Images + Posts is the selected development candidate, not an activated production family. The actual support response does not establish a verified supported legacy request configuration for this application. Keep the existing scope set and mandatory AVAILABLE readiness check. Do not silently omit a version header, perform a fallback, infer readiness from HTTP upload success, or acquire unrelated product permissions.

The pure contract now prepares an offline asynchronous PUT from the exact approved plan, bytes, identity and plan-bound initialization observation, checking the existing URL and expiry validator. It returns a copied byte buffer and no Authorization header. Initialization provenance must be supplied by a trusted durable claim in any future runtime; the pure contract does not authenticate that observation. The returned URL and bytes are transient; no logging or durable storage. The new response classifier recognizes a 201 nonredirected fixture as uploaded-unverified, not available or executable. Known rejection statuses are failed; other outcomes are unknown and require reconciliation. No network calls, retry or fallback. Two new fixture tests check binding, byte copying, expiry, hostile destinations and status handling. CI pending.

Next, seek a specific developer-supported method for reading the exact member-owned image's readiness with the current grant. If a separate asset-only pilot is later explicitly authorized, use one synthetic image, one registration/upload, tightly bounded documented readback on its own returned ID, no Posts call, no automatic retry, a durable orphan/uncertain-outcome journal, and a separately reviewed retention/reconciliation plan. Do not run that pilot from this PR. No live asset creation or publication authorized.

CI 47563228634 on b434b3f4e5fee1a8f279459b05da64a8c28a84af passed all active jobs before this change.


## Asset-only pilot journal candidate — 2026-12-05

CI 47563855960 on 9a65e459be2b7e34bd4bed5ce9f83661279b3d0c failed Core typecheck: the asynchronous upload test fixture widened the exact 202610 literal into string. Other active jobs passed. The fixture literal is corrected in 374de7f63f92af47d793e5e8e18bf1d0345d69f1; this is a test typing correction, not a relaxation of the API contract. New CI must verify the two upload tests.

The new offline image-asset-pilot-journal module prepares a separate one-shot journal for a future asset-only owner pilot. The binding hashes the schema, version, account ID, image SHA-256 and expiry. It is not a publication plan or a signed authorization. A trusted interactive operator and an independently reviewed immutable synthetic fixture will be required for a real pilot. A local exclusive directory creation and durable exclusive event files prevent reopening or overwriting the same journal. The private parent and child directories require owner UID, canonical paths and 0700 permissions; records require regular 0600 files, one hard link and bounded size. Each file and directory is synced before returning. The single claim handle serializes transitions, becomes unusable after a failed transition or completion and cannot be reopened.

Stages: claimed, initializing (before future registration), registered (exact returned image URN), uploading (before future PUT), outcome. Terminal upload success is uploaded-unverified, never AVAILABLE. Unknown or interrupted stages require reconciliation; a known registered image is retained for orphan review. No retry, reset, auto-cleanup, delete, provider write, GET or post creation is implemented. No credentials, image bytes, text, ALT or signed upload URLs are persisted. A same-UID attacker or a different journal directory is outside this local journal's exclusion guarantee; production/pilot deployment must enforce one canonical root, separately authorize the exact fixture and validate its normalized bytes. If registration acknowledgement is lost or the response cannot be parsed, a remote orphan may exist without a known ID. A crash between remote acceptance and persistence is not proof of failure; preserve the journal and reconcile manually. The local journal is not a distributed transaction.

Four tests exercise real local filesystem exclusivity, monotonic stages, orphan identity retention after expiry, concurrent transitions, corrupt records, gaps, symlinks, and replay refusal. All use synthetic identities and disposable private directories. No live LinkedIn request is made. The current increment does not yet compose the journal with the REST transport or certify any live entitlement/readback. Next implement a closed-mock asset-only controller and fault tests, then separately review a strictly bounded operator-only transport and explicit approval for one real synthetic asset, no Posts endpoint. The exact supported readback strategy and retention/cleanup of remote orphan assets remain open.


## Closed asset-only simulation — 2026-12-05

CI 47564347283 on d5a503d9e0c0713fddb7223d52f12cfb50001000 passed all active jobs. Core passed 171 general + 3 SDK/gateway + 3 consecutive browser + 9 existing Mongo + 2 image Mongo + 1 simulation tests, including the corrected two asynchronous PUT tests and four real filesystem journal tests. Authenticated Mongo, Keycloak and Media passed; npm audit reported zero vulnerabilities.

The new image-asset-pilot-simulation service composes the pure REST initialize/PUT builders with the actual one-shot filesystem journal. It accepts no caller-supplied identity, image, credentials, provider transport or post endpoint. A fixed synthetic one-pixel PNG and synthetic account produce an expiring confirmation binding (maximum 15 minutes). The fixture uses local mock functions only; it checks exact request methods, URLs, payload, version, MIME, bytes and preceding durable stage. No global fetch or credential vault is used.

On a valid registration-shaped fixture response, the exact syntactically valid image URN is recorded before parsing the upload URL. Thus a bad or expired destination retains known orphan evidence and stops before upload. If the registration observation is malformed or acknowledgement is lost, the journal remains uncertain and may have no image ID. If the registered image cannot be persisted, the returned in-memory ID is explicitly marked as not a confirmed journal receipt. A successful asynchronous upload remains uploaded-unverified, with reconciliation required, not AVAILABLE. All paths disable publication and prohibit retry. A failed terminal journal write produces unknown with journalConfirmed=false; there is no second write attempt. No readiness request or implicit legacy fallback exists.

Three tests exercise the actual filesystem and pure wire candidates: full asset-only success, eight fault variants (initialize rejection/acknowledgement loss/malformed response, hostile or expired destination, upload rejection/acknowledgement loss/unexpected status), wrong or expired confirmation, and concurrent one-shot exclusion. Each fixture verifies retained journal evidence and absence of URL, token or text. All tests are offline and synthetic. CI evidence for this increment is pending.

Next gate: independently review an operator-only, bounded actual registration/upload transport that cannot invoke Posts or a refresh, and its fixed private journal path, enrollment verification, synthetic fixture validation, secret handling and remote asset retention/uncertain outcome process. Actual readiness remains blocked pending confirmation of a supported readback method using existing scopes. No live asset creation, provider GET, new grants, deployment or publication is authorized by this increment.
