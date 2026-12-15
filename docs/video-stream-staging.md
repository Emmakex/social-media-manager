# Video staging candidate (offline)

The video reference diagnostic received an MP4 reference from ChatGPT on 2026-12-12, classified as known-eu; no bytes retrieved and no provenance verified. The gateway diagnostic is independent of this candidate.

The new staging helper consumes an already supplied async byte stream. It accepts only status 200, exact video/mp4, identity encoding and a single canonical bounded Content-Length; partial responses are rejected. The caller must enforce duplicate raw HTTP header rejection. It writes the original bytes in 64 KiB pieces into an exclusive 0600 file within a unique 0700 directory under a private canonical owner root, counts exact length, computes SHA-256, syncs and removes incomplete artifacts on handled failures. A minimal ftyp hint is not validation of a playable MP4. Abort checks are cooperative; a future transport must terminate stalled streams independently.

Tests use synthetic data, including a 150,000,000-byte stream with a container hint, not a real playable video. No network calls, source URL, live asset, publication or credentials are used. No production runtime imports this helper.

Remaining gates: dedicated owner/operator video authority and exact approved destination, DNS-pinned HTTPS transport with hard total/idle deadlines, raw-header checks and no redirects, disk quota/concurrency/TTL and crash cleanup, isolated decoder verification, durable digest-bound immutable plan and exclusive provider claim. Validate current OAuth entitlement before any LinkedIn video upload. Keep the existing image path unchanged. Never expand an image authorization into video authorization or treat a signed URL as provenance.

## HTTPS transport candidate

The isolated transport selects one exact compiled destination supplied independently by a future dedicated video authority. It uses public IPv4-only DNS resolution (all returned answers must pass the existing IP filter), connects to one pinned numeric address, verifies TLS identity for the original host, sends no bearer token or cookies, rejects redirects/non-200, duplicate relevant headers and transfer encoding, and passes the response stream to the bounded staging helper. Candidate network limits: 120 seconds total and 10 seconds socket inactivity. Abort destroys the request; disk operations remain cooperative. No automatic retry. Errors exposed by the transport are redacted; OS-level quotas and crash recovery are not implemented.

Five offline tests cover target selection, DNS filtering, request options, raw-header validation and pre-network rejection. They do not prove live TLS behavior, cancellation on a stalled socket or actual MP4 delivery. Those require a controlled transport integration test before activation. No runtime or MCP tool imports the candidate. Dedicated video authority, quota, expiration, decoder verification and provider execution remain separate gates. Existing image policy grants no video retrieval authority.
