# Media ingestion R2 — review and operational contract

## Scope and evidence

This is a media-only, opt-in gateway candidate based on commit
`d7b2f3ffe071b39f31aa7887a7d22a1e688203f9`. The certified source archive SHA-256 is
`230887a3d679fa71214ffdc90009e53dfef2fad5a5c108db8ed1b0dd3c2a4f97`.
The isolated OVH laboratory passed TypeScript, 143 unit tests and three SDK/gateway integration tests. A temporary media-only gateway received a real PNG via the ChatGPT MCP connector, normalized it through the isolated Unix socket worker, stored a private asset, and returned a receipt. A separate local disk check confirmed the normalized byte length, SHA-256, PNG dimensions, regular file and mode 0600. The receive gate was then removed. This is operator-observed certification evidence, not a GitHub CI result. No real image publication was requested. No image, signed URL, asset identifier, private configuration, or credential belongs in this public repository.

## Runtime contract

- Explicit `--media-ingestion` mode is mutually exclusive with publication, drafts and diagnostic file probes. Only status and media ingestion are advertised. This does not activate the mode in any existing service.
- OAuth uses the bound owner and workspace, exact audience and the separate `social:read` and `social:media:ingest` grants. A read-only grant can discover the tool but cannot ingest. Check the authorization again before and after critical operations.
- The tool uses `openai/fileParams` for the nested image reference. A canonical HTTPS URL on the single operator-reviewed host is required; the downloader pins public IPv4 and verifies TLS, forbids redirects, bounds response size and accepts PNG/JPEG only. No WebP, animation, or arbitrary URLs.
- The receive gate is absent by default. In a canonical owner-only configuration directory (0700), the optional `media-ingestion.json` must be a regular, unlinked file (0600), with precisely the fields mode=media-ingestion, enabled=true, epoch (64 lowercase hexadecimal characters), host (one exact reviewed hostname), expiresAt (Unix milliseconds), publicationEnabled=false. The runtime caps future expiry at 30 minutes. Use the shorter operator-approved window and remove the gate after the test. Do not copy credentials or gate files into Git.
- The worker receives bounded input through a fixed Unix socket, `/run/smm-media-staging/normalize.sock`. Maximum input/output 5 MiB, maximum 16 million pixels. Pillow normalizes to fresh RGB/RGBA PNG or JPEG pixels, removing metadata. The receipt binds the normalized bytes and includes an expiration time. It does not assert cryptographic provenance of the host reference.
- The dedicated `media-assets` directory is private (0700); files are 0600. A quota of 40 entries and 256 MiB (including record overhead) and an exclusive root lock constrain the store. TTL is 24 hours; periodic maintenance runs every five minutes during media runtime operation. A stale lock or unsafe inventory fails closed. Do not steal a stale lock while any writer exists. An uncertain receipt must be reconciled by an operator; never automatically retry.
- R2 emits fixed stage codes only, not exception messages, URLs, credentials, ALT text, file names or image bytes. Prior R1 rejection cause remains unknown.

## Isolated worker reproducibility (Linux/systemd)

The certified lab used Ubuntu 24.04-compatible x86_64, Python 3.12 and the Pillow 13.0.0 wheel locked in `media/requirements-ci.txt`. Build an isolated, root-owned, read-only virtual environment from that exact verified wheel (no global pip install); use the repository's `media/normalize_image.py`. Run the existing Python normalization tests first. The gateway must not be granted root, a Docker socket, or network access on behalf of the worker.

Use a dedicated systemd socket with ListenStream=/run/smm-media-staging/normalize.sock, Accept=yes, SocketUser/SocketGroup set to the dedicated gateway identity, SocketMode=0600, DirectoryMode=0755, MaxConnections=1, Backlog=1, RemoveOnStop=yes. The parent must be canonical, root-owned and not group/other writable. The per-connection service executes the root-owned venv Python with `-I -B -u` and the root-owned normalizer script, StandardInput=socket, StandardOutput=socket, StandardError=null. The tested restrictions include DynamicUser=yes, NoNewPrivileges=yes, PrivateNetwork=yes, PrivateDevices=yes, PrivateTmp=yes, ProtectSystem=strict, ProtectHome=yes, ProtectKernelTunables=yes, ProtectKernelModules=yes, ProtectControlGroups=yes, RestrictNamespaces=yes, RestrictSUIDSGID=yes, RestrictAddressFamilies=AF_UNIX, SystemCallFilter=~socket socketpair, SystemCallErrorNumber=EPERM, LimitCORE=0, empty CapabilityBoundingSet, TemporaryFileSystem=/run:ro, InaccessiblePaths=-/var/lib/docker -/var/lib/containerd, MemoryMax=512M, MemorySwapMax=0, CPUQuota=100%, TasksMax=16, RuntimeMaxSec=15s, TimeoutStopSec=1s, KillMode=control-group, UMask=0077. The inherited connection is usable without creating sockets. Verify owner/mode, reject a foreign UID, and test actual normalization over the socket before any exposure. These are reviewable lab settings, not an unattended installation instruction; persistent provisioning, dependency/security review and deployment require separate approval.

## CI and release gates

Run the existing locked dependency install, typecheck, unit suite, Mongo integration, and Python/TypeScript real normalizer integration. In addition run the media OAuth SDK and public-mode gateway integration tests explicitly under Node 22.16.0. These tests use isolated fixtures, not a real OAuth grant, private image or live provider account. Do not deploy from CI.

Before any permanent activation: verify CI against the exact PR head; review the final diff and provider dependency advisories; establish a persistent least-privilege worker and a separately reviewed expiry/cleanup process that works when media runtime is stopped or rolled back; reconcile any retained temporary asset without deleting unexpired records blindly. Restore and verify the previous gateway on rollback. Keep receipt provenance marked unverified unless independently established. The gate is not bound to a single image digest and must be operationally restricted to the approved call. Image drafts, approval, and real provider publication remain separate release gates. No merge or deployment is authorized by this document.

## Integration status

The documentation records the verified R2 candidate. The exact candidate source and additional CI step must be present in the same PR before it is eligible for review or merge. A draft PR and a successful documentation-only CI run do not certify the integrated source.
