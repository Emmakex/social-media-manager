# Video staging candidate (offline)

The video reference diagnostic received an MP4 reference from ChatGPT on 2026-12-12, classified as known-eu; no bytes retrieved and no provenance verified. The gateway diagnostic is independent of this candidate.

The new staging helper consumes an already supplied async byte stream. It accepts only status 200, exact video/mp4, identity encoding and a single canonical bounded Content-Length; partial responses are rejected. The caller must enforce duplicate raw HTTP header rejection. It writes the original bytes in 64 KiB pieces into an exclusive 0600 file within a unique 0700 directory under a private canonical owner root, counts exact length, computes SHA-256, syncs and removes incomplete artifacts on handled failures. A minimal ftyp hint is not validation of a playable MP4. Abort checks are cooperative; a future transport must terminate stalled streams independently.

Tests use synthetic data, including a 150,000,000-byte stream with a container hint, not a real playable video. No network calls, source URL, live asset, publication or credentials are used. No production runtime imports this helper.

Remaining gates: dedicated owner/operator video authority and exact approved destination, DNS-pinned HTTPS transport with hard total/idle deadlines, raw-header checks and no redirects, disk quota/concurrency/TTL and crash cleanup, isolated decoder verification, durable digest-bound immutable plan and exclusive provider claim. Validate current OAuth entitlement before any LinkedIn video upload. Keep the existing image path unchanged. Never expand an image authorization into video authorization or treat a signed URL as provenance.
