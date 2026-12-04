# ChatGPT-generated image transfer

Primary acceptance criterion: generate an image in ChatGPT and transfer its actual bytes to our private asset store without the owner downloading, uploading or copying an asset ID. The owner still reviews the exact normalized image and text before any publication.

## Official mechanisms
- Plugin SDK reference: https://developers.openai.com/plugins/reference#file-apis
- ChatGPT Library: https://help.openai.com/en/articles/20001052-using-library-to-manage-files-in-chatgpt
- GPT Actions file input (a different integration surface): https://developers.openai.com/api/docs/actions/sending-files

Plugin metadata `openai/fileParams` declares a top-level file object with required `file_id` and `download_url`, optional `mime_type` and `file_name`. The plugin reference documents the file handoff, but does not guarantee that fresh native image generations are available to our existing connector.

## Gates
1. Test the isolated reference probe through the actual ChatGPT host with a generated image, separately with a library-selected generated image, then with an existing user attachment as a control. Never fabricate file references. Probe only checks shape and authorization; no bytes retrieved, no provenance claim. Do not retain request payloads or signed URLs in logs.
2. If the host supports it, implement bounded HTTPS retrieval with a reviewed exact provider destination policy, public IP/DNS pinning, redirect denial, timeouts, byte limits, no credential forwarding, no URL or reference echo, and sandboxed normalization. The input field alone does not establish trusted provenance. Test against SSRF, DNS rebinding, expired references, malformed content, and oversized payloads.
3. Prove actual bytes received from the generated image, normalized and privately stored, then link asset to immutable draft and owner review. No manual local file transfer or ID copying on the normal path.
4. If direct handoff is unavailable, evaluate the authorized in-ChatGPT Library picker as an intermediate no-download path. A separate GPT Action may warrant a compatibility test, but is not assumed to be available in the existing MCP chat. Server-side generation through a metered API is a separate option only with explicit cost approval.

Browser upload PR #45 is contingency only, not a completion criterion. Do not deploy diagnostic or retrieval paths into the live text runtime without separate scoped testing. No new spend or publication authorized by this design.
