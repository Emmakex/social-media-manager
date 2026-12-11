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


## Browser certification candidate

The initial browser-controller CI run 47550756276 failed TypeScript compilation in the test fixture (AddressInfo narrowing and a potentially repeated CSP header). Both test types were corrected in 54cc1bab01383009f0860abbd5b0ed4575c4cb5b. CI run 47551229098 passed core/media: 153 general + 3 SDK/gateway + 9 existing Mongo + 2 image Mongo tests, including both loopback owner HTTP tests and real TTL deletion, with npm audit reporting 0 vulnerabilities.

The new test/owner-image-browser.integration.mjs uses the runner-installed Chrome binary, a fresh local profile, ephemeral HTTPS server and synthetic CRC-verified 1x1 PNG. It exercises actual browser navigation, native form POSTs (not manually supplied Origin/Cookie), required confirmation, secure HttpOnly SameSite cookie, exact decoded image/ALT and commentary, receipt creation, cookie deletion and return to login. It checks observed Origin/referrer headers and local-only page requests. The lab accepts only an explicitly constructed HTTPS 127.0.0.1 origin with canonical non-default port. Default production origin is unchanged and no request header selects an origin. Chrome trust is limited to the ephemeral fixture SPKI pin; no global certificate bypass, system trust changes or sandbox disabling. Test opt-in and runner binary path are explicit. No npm browser dependency or live identity is introduced.

Run in a dedicated unprivileged CI environment only. This candidate test is not evidence until the corresponding CI execution passes. It is not a certification of the live reverse proxy/TLS, accessibility with assistive technology, real OAuth, authenticated database privileges, or production activation. No routes are registered by this test. No public credentials or actual assets are used.


## Repeatability and authenticated Mongo evidence — 2026-12-05

CI run 47552863714 on e85c902afae4f13abf581ee8e8719c084d7cf29a passed the independent mongo-image-auth job, with AUTHENTICATED_IMAGE_PORTS_AND_EXCLUSIVE_INSERT_OK, MONGO_AUTH_LEAST_PRIVILEGE_DENIALS_AND_INTEGRITY_OK and MONGO_AUTH_LAB_TESTS_OK_NO_PRODUCTION observed. This certifies the proposed collection-scoped role in the disposable authenticated CI container, not production provisioning.

The same run completed all real Chrome form/session assertions (REAL_HTTPS_BROWSER_REVIEW_OK_NO_PUBLICATION), but the test failed in final cleanup with ENOTEMPTY while removing the temporary Chrome profile. The overall run is not green; subsequent core integration and audit steps were not reached. Earlier run 47552421302 remains the complete successful baseline.

The browser fixture now requests graceful Browser.close via CDP, releases pending CDP requests on disconnect, uses an isolated process group for the fixture only, bounds termination waits, retries transient filesystem removal failures and verifies the fixture directory is absent. Cleanup errors remain fatal and preserve original test failures. CI requires three consecutive independent browser certifications and cleanup successes; no failed functional test is automatically retried or ignored. This correction still requires CI evidence. No authentication or publication protections were weakened and no production browser profile, Mongo instance or actual asset is involved.
