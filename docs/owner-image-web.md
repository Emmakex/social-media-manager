# Owner image browser review — isolated candidate

Date: 2026-12-05. Scope: PR #52. The browser handler is not mounted in the public gateway and does not create an OAuth grant, call a provider or enable execution.

## Boundaries

- Reuse the existing OwnerSessions password verifier and one-time challenge implementation. Supply a separate OwnerSessions instance for image review (no shared session state with text publication), with a separately reviewed server-side verifier. Never expose the owner secret to MCP.
- OwnerImageWeb accepts only GET /owner/image/review with exact draftId/planId, POST /owner/image/login and POST /owner/image/approve. Canonicalize only the known ChatGPT attribution parameter on the GET route. All POSTs require exact https://social.kairoseth.com Origin and bounded form encoding; no query string, duplicates or arbitrary callback.
- Separate __Host-smm-image-owner cookie, Secure, HttpOnly, SameSite=Strict, Path=/, ten-minute lifetime. Clear it after a recorded review. Cookie is not a bearer grant. The common ingress strips both owner cookies before issuer forwarding, rejects Authorization, duplicate sensitive headers, transfer encoding and oversized bodies. Actual route registration, trusted TLS/Host boundary, forwarded header handling and limits remain separate review gates.
- The owner coordinator, not the web handler, owns the challenge consumption and rechecks account, immutable plan, bytes, expiry and session before recording review-only evidence. No approval or submission MCP tool is introduced.
- Render exact normalized bytes inline, escaped text and ALT, no third-party content, no scripts, no-store, CSP and frame denial. Use strict-origin consistently in header and HTML metadata, matching the existing text owner form policy: origin only, no identifiers in cross-origin referrers, and compatibility with a same-origin form POST. The preview and success page explicitly say publication remains disabled. No later execution authorization is implied.
- The return state is reviewed, executionEligible=false. Any unavailable operation returns a generic rejection; never automatically retry a potentially completed write. Query the receipt separately.

## Test evidence and remaining gates

The previous Mongo CI run 47550257339 on 34a6669d9c71a3bf13eeb59f6e0d0cdcb70ae933 passed core and media: 151 general + 3 SDK/gateway + 9 existing Mongo + 2 new Mongo image tests, 0 npm vulnerabilities reported. The actual TTL monitor removed the expired synthetic draft, preserved the live draft and left independent review evidence. This does not establish a production deletion SLA.

The new owner-image-web tests run the existing bounded HTTP dispatcher and actual owner coordinator against an ephemeral loopback listener, synthetic private bytes and memory review ports. They exercise login, origin, cookies, exact fields, CSP, digest-bound preview, explicit confirmation, duplicate/oversized input, replay, account mismatch, expiry and rejection of the text approval route. The test HTTP requests simulate browser headers; they do not prove browser behavior, TLS termination, real OAuth or authenticated Mongo permissions. Verify actual browser form behavior and accessibility in an isolated HTTPS test before registration. Do not mount the image handler in phase 8 or the public connection as part of this PR. No production deployment or real publication.
