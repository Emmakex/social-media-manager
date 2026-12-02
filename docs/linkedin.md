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
