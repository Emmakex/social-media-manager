# Video review persistence and browser candidate

The review coordinator can now be composed with a dedicated append-only MongoDB collection (video_review_ledger) and a shared owner session scoped to video-review. A unique plan ID prevents replacement and duplicate evidence, majority/journal write concern and primary/majority reads are required, and TTL indexes are rejected. Only metadata and digests are retained, never commentary, bytes, credentials or provider tokens.

The unmounted browser adapter proposes /owner/video/review, /owner/video/login and /owner/video/approve. It uses the existing secure owner cookie, strict origin, one-use challenge, no-store responses, restrictive CSP, escaped text and exact form fields. It displays the title, complete text, byte count and hash; video playback is not yet implemented. Review is not publication authority.

Production provisioning, least-privilege MongoDB role verification, trusted draft/receipt wiring, media preview, actual HTTPS integration, route registration and a separate one-shot execution gate remain required. No provider operation, deployment or new permission.
