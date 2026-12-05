# ChatGPT-generated image transfer

Primary acceptance criterion: generate an image in ChatGPT and transfer its actual bytes to our private asset store without the owner downloading, uploading or copying an asset ID. The owner still reviews the exact normalized image and text before any publication.

## Owner-approved source policy

Exactly three supported source paths for this phase, in priority order:

1. Direct ChatGPT-generated image to MCP via host-supplied file reference.
2. ChatGPT Library selection to MCP via host-supplied file reference.
3. Google Drive to MCP using an explicitly authorized image file (no local download/upload).

All paths converge on the same bounded ingestion, normalized private asset, immutable draft and human review. No arbitrary URL import, public sharing, SSH file transfers, manual browser upload or paid generation API as a supported workflow. PR #45 is out of the selected scope and must not be deployed.

### Google Drive candidate
First test whether ChatGPT can supply a host file reference for an image selected from the connected Drive. If this works, reuse the existing reference path. Otherwise evaluate a dedicated Drive adapter using Google Picker and the narrow `drive.file` scope, with explicit account and file authorization. The current ChatGPT Drive connection does not automatically grant our OVH backend its credentials. No new OAuth grant is requested by this document.

For the dedicated adapter, fetch metadata and exact binary content via Drive API v3 `files.get` with `alt=media`, not a public share URL. Use only a fixed Google API destination, validate the file ID, reject folders, shortcuts and non-image/native Google documents, require downloadable selected files, enforce limits on declared and streamed size, verify revision/content consistency where supported, and deny redirects unless a separately reviewed destination policy is implemented. Do not retain tokens or expose them to MCP arguments. Reuse sandboxed normalization and the private store. No write permission use or Drive sharing changes.

References:
- https://developers.google.com/workspace/drive/api/reference/rest/v3/files/get
- https://developers.google.com/workspace/drive/api/guides/api-specific-auth

## Official mechanisms
- Plugin SDK reference: https://developers.openai.com/plugins/reference#file-apis
- ChatGPT Library: https://help.openai.com/en/articles/20001052-using-library-to-manage-files-in-chatgpt
- GPT Actions file input (a different integration surface): https://developers.openai.com/api/docs/actions/sending-files

Plugin metadata `openai/fileParams` declares a top-level file object with required `file_id` and `download_url`, optional `mime_type` and `file_name`. The plugin reference documents the file handoff, but does not guarantee that fresh native image generations are available to our existing connector.

## Gates
1. Test the isolated reference probe through the actual ChatGPT host with a generated image, separately with a library-selected generated image, then with an existing user attachment as a control. Never fabricate file references. Probe only checks shape and authorization; no bytes retrieved, no provenance claim. Do not retain request payloads or signed URLs in logs.
2. If the host supports it, implement bounded HTTPS retrieval with a reviewed exact provider destination policy, public IP/DNS pinning, redirect denial, timeouts, byte limits, no credential forwarding, no URL or reference echo, and sandboxed normalization. The input field alone does not establish trusted provenance. Test against SSRF, DNS rebinding, expired references, malformed content, and oversized payloads.
3. Prove actual bytes received from the generated image, normalized and privately stored, then link asset to immutable draft and owner review. No manual local file transfer or ID copying on the normal path.
4. Independently validate the Library selection and Google Drive paths, including actual byte ingestion and negative authorization tests. No other source paths are in scope.

Browser upload PR #45 is excluded from the selected workflows. Do not deploy diagnostic or retrieval paths into the live text runtime without separate scoped testing. No new spend or publication authorized by this design.

## Live reference diagnostic evidence — 2026-12-04

The deployed temporary OAuth-compatible file probe was discovered by ChatGPT; its status call reported publication disabled. Two actual host calls succeeded: a user-attached WebP screenshot and a newly generated PNG from the same chat. Both returned referenceReceived=true, the declared MIME, bytesRetrieved=false, provenanceVerified=false, publicationEnabled=false. No file IDs or signed URLs are retained in this record. This proves native generated-image reference handoff, not byte retrieval. Library and Drive remain untested.

The offline downloader candidate accepts only exact reviewed HTTPS hostnames supplied by trusted server configuration, with no default allowlist. It resolves IPv4 A records once, rejects nonpublic/special addresses, connects directly to a pinned numeric address while validating the original TLS hostname, refuses redirects, sends no OAuth credentials, bounds time and body size, and accepts only PNG/JPEG matching the response signature. Actual provider destinations have not yet been observed/reviewed, and HTTPS egress, live retrieval, full decoding and OS isolation still require separate testing. WebP references are supported by the diagnostic only; normalization currently accepts PNG/JPEG. Tests use synthetic responses and address validation, not live provider requests.
