# Synthetic systemd broker rehearsal

Run only from a reviewed pinned checkout after CI, as the existing unprivileged OVH operator: bash scripts/smm-video-sandbox-smoke.sh broker. The default sandbox-only mode is retained. The existing script generates the trusted two-second fixture, materializes reviewed native dependencies in a disposable root and builds the exact transient systemd command with unchanged isolation controls. The new operator-only host entrypoint opens the real SQLite journal and Unix socket in a temporary private directory, creates one job and dispatches it to the broker. Its injected executor uses the fixed command prefix supplied by the trusted shell, appends only canonical validated job JSON, and invokes sudo -n systemd-run without shell evaluation. No new sudo grant, service installation or gateway change is made. Do not expose this operator-only adapter to MCP or accept its command prefix from a remote caller.

The child runs as a dynamic non-root user in the disposable root, verifies network denial and the exact fixed synthetic input, decodes both streams, and emits one bounded canonical digest-bound receipt over stdout. The host checks and commits it before returning the socket reply, verifies duplicate dispatch rejection and reopens the journal to confirm persistence. The original host digest is checked by the existing script. Timeout/failure leaves the broker claim intact during the rehearsal; the shell must stop the transient unit before removing the disposable root. The temporary journal is deleted after the rehearsal; this is not a permanent job store.

Expected markers: VIDEO_SYSTEMD_BROKER_VALIDATED, VIDEO_SYSTEMD_WORKER_NETWORK_DENIED, VIDEO_SYSTEMD_DUPLICATE_REJECTED, VIDEO_SYSTEMD_DURABLE_RECEIPT_OK, VIDEO_SANDBOX_HOST_DIGEST_OK, NO_GATEWAY_CHANGE, NO_REAL_VIDEO_TRANSFER, NO_PUBLICATION. A failure is not proof of child termination. The operator must confirm cleanup before another attempt. The actual broker mode passed on OVH on 2026-12-12 at the exact revision recorded below.

This uses a trusted existing operator's sudo privileges, not a production permission architecture. No real MP4, permanent broker or cross-UID public gateway handoff is activated. Future deployment must replace this rehearsal command adapter with a narrowly constrained service boundary, immutable input lifecycle, durable cleanup and owner-bound MCP controls. LinkedIn upload and publication remain separate.

## OVH result — 2026-12-12

Operator-reported terminal evidence at revision `695ef84064608205dc3b5cf3a0ba86aceb8814ce`; Core CI run [49014597766](https://github.com/Emmakex/social-media-manager/actions/runs/49014597766) completed successfully.

```text
VIDEO_HOST_DEPENDENCY_PREFLIGHT_OK
VIDEO_PRIVATE_NATIVE_FILES_READY=216
VIDEO_PRIVATE_LOADER_CACHE_READY
REVISION=695ef84064608205dc3b5cf3a0ba86aceb8814ce
VIDEO_SYNTHETIC_FIXTURE_READY
VIDEO_SYSTEMD_BROKER_VALIDATED
VIDEO_SYSTEMD_WORKER_NETWORK_DENIED
VIDEO_SYSTEMD_DUPLICATE_REJECTED
VIDEO_SYSTEMD_DURABLE_RECEIPT_OK
VIDEO_SANDBOX_HOST_DIGEST_OK
NO_GATEWAY_CHANGE
NO_REAL_VIDEO_TRANSFER
NO_PUBLICATION
```

This confirms the positive synthetic end-to-end rehearsal, duplicate rejection and receipt persistence after reopening the local journal. It does not certify permanent services, cross-UID gateway authorization, physical storage quotas, crash recovery under OS termination, malformed real media, or LinkedIn multipart upload. The temporary operator sudo adapter must not be used as a public or permanent production interface.
