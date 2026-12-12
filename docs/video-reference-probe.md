# Native video: reference-only SDK diagnostic

Issue #53 / draft PR #54. This is the first reference boundary, not the live upload tool.

The existing v0.2.0 image integration uses openai/fileParams and a strict object containing download_url and file_id, plus optional MIME and name. The isolated video probe follows that shape with the parameter video, requires the existing owner context and social:read, and validates canonical HTTPS URL shape using the existing pure target helper. Its host category is diagnostic only: known-eu, known-uk or unreviewed. Neither category authorizes network access or proves provenance. Unsupported/missing declared MIME is reported as such, never trusted. No DNS, HTTP, bytes, persistent records, raw host, signed URL, file ID or filename in results. No credentials or new OAuth scopes.

Three SDK in-memory tests cover tool metadata, redaction, classification and owner/scope/URL denials. This server is not mounted on the public gateway. A later explicitly reviewed deployment must register only the reference probe with request-local existing authorization, verify actual host file delivery, and remove/disable diagnostic access if required. Do not pass an MP4 to the image ingestion tool, infer a signed URL, or relax existing exact destination policy. Actual video delivery through ChatGPT is unverified until a real attached fixture succeeds.

The first MP4 pilot remains subject to separate size, stream and decoder controls, safe private storage and owner-approved publishing. Production v0.2.0 is unchanged.
