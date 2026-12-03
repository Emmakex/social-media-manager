# LinkedIn personal — integration contract

## Official references (reviewed 2026-12-02)

- https://learn.microsoft.com/en-us/linkedin/shared/authentication/getting-access
- https://learn.microsoft.com/en-us/linkedin/consumer/integrations/self-serve/share-on-linkedin
- https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/posts-api
- https://learn.microsoft.com/en-us/linkedin/marketing/restricted-use-cases
- https://www.linkedin.com/developers/apps

Self-service Share on LinkedIn grants w_member_social; Sign In with LinkedIn using OpenID Connect provides identity scopes. Request only openid, profile and w_member_social initially. Do not assume member read/analytics permissions. The posting endpoint must be selected and tested against the app's enabled products; use supported documented versioning where required. Personal and organization accounts are distinct.

## Owner setup (not yet done)

Create developer app, associate and verify the required LinkedIn Page if requested by portal, configure privacy policy and exact HTTPS callback, enable products, and securely provision app credentials on the isolated deployment. Proposed callback: https://social.kairoseth.com/oauth/linkedin/callback (not deployed; register only after route and domain are confirmed). Never paste client secret or access token into chat or public repository.

Implement server-side OAuth authorization-code flow: session-bound single-use state, short expiration, exact redirect, secure token exchange and verified identity; use PKCE where supported. Encrypt tokens, track scopes/expiry and require reconnect when necessary. Do not assume refresh tokens are available.

## Test publication

Mock text-only publication first. Live test requires connected owner identity, exact preview and separate approval. Record provider status and post identifier from official response. Provider acceptance is not independent visibility verification; read back only with granted permissions, otherwise ask owner to verify in LinkedIn.

## Career and business

No general member job-search or messaging API is assumed. Do not scrape logged-in pages, automate connection requests, mass-message, or repurpose restricted LinkedIn API data into a prospecting database. Use user-provided links, permitted job feeds, official employer pages, Gmail alerts and independently authorized data; draft messages for manual review and sending. Keep CVs, contacts and application outcomes private. Future org publishing, analytics, media and other capabilities require explicit entitlement checks.

## First owner enrollment (Phase 4A)

ChatGPT status tool successfully invoked against the deployed public MCP. Do not disturb its configuration. Initial developer smoke enrollment uses LinkedIn's official Developer Portal token generator (member / 3-legged grant), not a newly exposed callback. Create or select an app, enable Sign In with LinkedIn using OpenID Connect and Share on LinkedIn, request exactly openid, profile, w_member_social. Portal app/page verification and product entitlement remain operator prerequisites. See https://learn.microsoft.com/en-us/linkedin/shared/authentication/developer-portal-tools and https://learn.microsoft.com/en-us/linkedin/shared/authentication/token-introspection and https://learn.microsoft.com/en-us/linkedin/consumer/integrations/self-serve/sign-in-with-linkedin-v2 .

After CI passes, run python3 scripts/linkedin-enroll.py interactively on OVH. It reads secrets without terminal echo, pipes them only to the local Node process, checks official introspection (active, 3L, exact application, expiry and scopes) and UserInfo over TLS with no redirects. Optional introspection fields are required by our stricter policy; if absent, block and review. Display name is shown privately in the terminal for explicit owner confirmation; never included in the repository or MCP result. Store only provider subject, scopes, expiry, fixed owner/workspace binding and encrypted credentials in a new ~/.smm-linkedin-personal directory. AES-256-GCM key and ciphertext are both owner-local, mode 0600 under 0700 directory: this does not protect against a compromised host or same-UID attacker; keep the key out of ciphertext-only backups. No overwrite; partial failure preserves files for review. No refresh, automatic OAuth callback, public account access, DB or runtime wiring, or posting. The developer token generator is for initial testing; durable authorization-code/reconnect workflow remains future work. No assumption that OIDC subject is a Posts API author URN until verified. No live LinkedIn request was made in CI; tests use synthetic responses. Never paste secrets into chat.

## Phase 4D: actual enrollment and candidate text transport

Owner reported successful real LinkedIn enrollment via LINKEDIN_PERSONAL_VERIFIED, exact required scopes, expiry 2027-02-01T18:02:53Z, publicationEnabled=false. No member name, ID, token or secret is committed. Owner reported updating the public Emmake privacy page; independent confirmation of the finalized notices, consent evidence and retention arrangements remains outstanding. Do not extend processing before those requirements are resolved.

The candidate adapter uses the self-service Share on LinkedIn documentation (https://learn.microsoft.com/en-us/linkedin/consumer/integrations/self-serve/share-on-linkedin, reviewed 2026-12-03), which specifies POST /v2/ugcPosts for a member text share. The versioned Posts API separately supersedes UGC for marketing integrations; do not assume marketing entitlement or automatically fallback to another endpoint. Real endpoint entitlement and the subject-to-person-URN mapping remain unverified until separately approved live test. The internal reader validates private files, AES-GCM integrity, fixed owner/workspace, scopes and expiry, revalidates the token and subject before a candidate submit, and derives an account ID bound to app and subject. A 201 with a valid provider URN is acceptance, not independent visibility verification. Ambiguous outcomes never retry. No remote write was performed by tests. The adapter is NOT wired into the mock-only publication service or the public runtime. Before live use, wire durable atomic claim and independent approval, verify exact author/preview/account binding, finalize privacy gate and explicitly authorize one text publication. No additional tools exposed.

## Phase 4F: one-shot operator pilot (candidate only)

Before wiring public MCP publishing, prove one owner-approved text publication with a fixed local journal at ~/.smm-linkedin-pilot. This intentionally does NOT use synthetic staging MongoDB or expose apply over MCP. The owner terminal previews exact text, target account fingerprint, public visibility, expiry and SHA-256 hash. Apply requires typing the full hash with PUBLICAR and must not run before legal notice, consent, retention arrangements and explicit publication approval are confirmed. O_EXCL claim and file/directory fsync precede the single provider call. Claim persists on all outcomes; never delete it to retry. A crash or receipt error requires manual reconciliation. This provides one-shot exclusion in a stable local directory under the trusted OS operator, not global deduplication, distributed durability or protection from a compromised owner UID. A new plan cannot overwrite the existing one; expired or failed pilot requires reviewed operator recovery, not automated retries. No real provider requests made by tests. Plan stores user-supplied content in mode 0600; never commit it. The CLI has prepare, preview and apply, but deployment instructions only allow prepare/preview until privacy and approval gates are satisfied. Existing public MCP remains status-only. Future durable MCP integration and independent UI remain separate work.
