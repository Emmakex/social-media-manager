# R2 security review and persistent-media installation plan

Review date: 2026-12-05. Baseline: R2 ingestion commit 7f5c9fb002e7d6a0b9614392bd266c8da2df4e22, already verified in a temporary OVH runtime. The changes in this PR after that baseline require their own verification. This document and all units are preparation only; no deployment or merge is authorized.

## Review findings and release gates

| Area | Finding / action | Remaining evidence |
| --- | --- | --- |
| Authentication | Exact issuer/audience/owner binding, separate read + ingest scope, repeat authorization and gate checks before and after critical operations. Publication and drafts excluded in media mode. | Repeat real OAuth acceptance on final runtime, including revoked grant. |
| Download | Operator-reviewed single exact HTTPS hostname, public IPv4 DNS pinning, certificate hostname check, no redirect, 5 MiB cap, exact content type and signatures. No signed URL logs. | Egress firewall review; provenance still unverified, not authorization for an arbitrary host. |
| Request exhaustion | Existing 64 KiB HTTP parser and batch rejection. SDK 1.32.2 supports the additional element budget, explicitly enabled at 64 only in media connection mode; regression test must reject excess input without retrieval or persistence. | CI on exact head; re-test real client discovery after the change. |
| Decoder | Exact PNG/JPEG preflight and Pillow formats allowlist, 16 MP / 5 MiB limits, pixel-only output, RLIMIT_AS/CPU and systemd dynamic UID/network isolation. | Verify installed binary and bundled native libraries; real persistent socket and reboot tests. |
| Store | Private canonical directories, immutable records, 0600, no-follow, digest verification, exclusive quota lock, bounded inventory. | Corrupt records and stale locks fail closed and need operator reconciliation. TTL is logical expiry, not a guaranteed physical deletion deadline during a fault. |
| Maintenance | New independent local sweeper uses the same quota lock and record validation. Explicit root only; no scan of HOME, no network or publication tool. System timer persists across gateway shutdown and reboot. | Prove actual bind mount, permissions, lock collision, no credential access, restart and cleanup on isolated Linux fixture. |
| Operator gate | Closed by default, expiry, exact reviewed host. | Not bound to one input digest or single use. Keep closed outside an independently approved call; do not treat receipt as cryptographic file provenance. |
| Future publication | Ingested assets expire independently of plans today; no active image-publication claims are supported by this cleanup design. | Coordinate plan/approval/claim retention before enabling real multimedia publication. |

## Dependency review

- Node 22.16.0 was the historical test pin. [Node's November 11, 2026 security release](https://nodejs.org/en/blog/vulnerability/november-2026-security-releases/) includes patches for the 22.x line; CI now pins 22.23.5. This is a CI change only. Verify the actual installed runtime, security patch level and support status before activation; do not silently replace the existing production binary. Check the latest vendor advisories again at the actual release date.
- [MCP SDK GHSA-46jr-4wx8-v453](https://github.com/modelcontextprotocol/typescript-sdk/security/advisories/GHSA-46jr-4wx8-v453): patched in 1.32.0, but requires opting into maxToolInputElements. The locked 1.32.2 now uses the media-only budget above. [GHSA-f897-62hf-6gxq](https://github.com/modelcontextprotocol/typescript-sdk/security/advisories/GHSA-f897-62hf-6gxq) was patched in 1.30.1; the application retains its smaller body limit and rejects batches. CI runs a read-only npm audit of the full locked dependency graph at high/critical severity; never run audit fix automatically.
- The reviewed Pillow advisories [GHSA-78g4-xqwv-q3g8](https://github.com/python-pillow/Pillow/security/advisories/GHSA-78g4-xqwv-q3g8) and [GHSA-wqgw-9xfh-qf2g](https://github.com/python-pillow/Pillow/security/advisories/GHSA-wqgw-9xfh-qf2g) list 13.0.0 as fixed. Keep the exact certified wheel and verify the SHA-256 from media/requirements-ci.txt. This is not a comprehensive vulnerability clearance. Inventory the native shared libraries actually present in the wheel (including PNG/JPEG/zlib dependencies), their licenses and advisories, and verify Python, glibc, OpenSSL and OS security status before activation. Do not fetch a different unreviewed wheel or compile on the server as an automatic fallback.

### Locked Zod remediation

The new audit detected a high-severity issue in Zod 4.1.13 ([GHSA-mrhx-c7xc-m3w5](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5)). The branch now pins 4.6.7 in both package.json and package-lock.json. The exact registry integrity and lockfile delta were obtained from the isolated, read-only npm preview in [CI run 47534160611](https://github.com/Emmakex/social-media-manager/actions/runs/47534160611). That preview changed only the root Zod requirement and its package version, URL and integrity. The temporary preview step was removed; the mandatory audit remains. CI run 47534589464 passed with 160 Node tests and npm audit reporting zero vulnerabilities; subsequent changes require new CI and target-host runtime recertification.

## Reproducible, unprivileged preparation (safe to test without installation)

Use a fresh checkout pinned to the reviewed PR head. Linux x86_64, CPython 3.12 and a compatible glibc are required. Obtain the exact wheel from the official package index on a trusted unprivileged build host:

```sh
umask 077
WORK=$(mktemp -d)
mkdir -m 700 "$WORK/wheels"
python3.12 -m pip --isolated download --index-url https://pypi.org/simple --require-hashes --only-binary=:all: --no-deps -r media/requirements-ci.txt --dest "$WORK/wheels"
# Inspect the directory: exactly one matching, locked CPython 3.12 x86_64 wheel.
python3.12 -I scripts/prepare-media-worker.py --wheel "$WORK"/wheels/*.whl --output "$WORK/worker"
```

If pip is unavailable on OVH, transfer the exact reviewed wheel from a compatible builder, not a prebuilt venv from macOS. The preparer revalidates the wheel hash, restricts archive entries and expansion, verifies the Git blob hashes of the worker and test sources, creates a private venv without pip and executes the original six normalizer tests. It has no root, systemd, network or installation operations. Build on the target Linux ABI before installing; a prepared venv contains a host Python executable and is not a cross-platform artifact.

## Installation review plan (not authorized to execute in this PR)

1. Confirm production remains in its previous mode, receive gate absent and no active normalizer connection. Resolve any existing temporary worker socket/unit first; never overwrite it or run two listeners on the same socket. Confirm `ubuntu` is the actual dedicated gateway UID/group on the target. For other identities change both worker socket and maintenance units together and recertify.
2. Stage the reviewed worker under a NEW root-owned version directory /opt/smm-media-worker/pillow-13.0.0. Copy the validated normalize_image.py and venv from the target-host preparation, not arbitrary untrusted files. Verify root ownership and no group/other writable paths, file digests, no external symlinks except explicitly reviewed system Python links, and permissions allowing the dynamic worker UID to traverse and read. Re-run the worker tests as an unprivileged identity from the final path. Never execute a user-writable Python source as root. Do not replace an existing release.
3. Stage root-owned maintenance source at /opt/smm-media-maintenance, preserving src/runtime/media-maintenance.ts, src/storage/private-image-store.ts, src/storage/quota-image-store.ts, src/core/linkedin-image-plan.ts and the reviewed package.json. These modules depend only on Node built-ins; no npm install is required for this isolated executable. Ensure no source, parent or executable is writable by the gateway UID. Verify /usr/bin/node is the approved patched runtime.
4. Review the four files in deploy/media; install them with root:root 0644 under /etc/systemd/system only after separate authorization. Run systemd-analyze verify and inspect all expanded settings before daemon-reload. The worker's socket path intentionally matches the certified gateway path; no gateway code change is needed for the socket. Do not enable the socket or timer until the real isolated fixture certification passes.
5. For maintenance, the administrator registers exactly one canonical asset directory per timer instance, using `systemd-escape --path --template=smm-media-maintenance@.timer /absolute/private/config/media-assets`. Verify original root and parent are owned by the gateway UID, mode 0700, canonical and free of symlinks. Do not register arbitrary paths. The service uses a private /run alias and a bind mount of only that root (not the OAuth config), ProtectHome=tmpfs, private network, restricted socket creation, bounded memory and runtime. It must see the same lock inode as ingestion. Verify on the actual systemd version; a mount or sandbox failure must stop the service rather than relaxing protections.
6. On synthetic, disposable roots prove expiry at boundary, preservation of live records, digest rejection, stale pending cleanup, existing lock rejection, and no ability to read OAuth secrets or access the network. Test actual socket normalization for valid/invalid images, foreign UID denial, and the same checks after reboot. Verify the gate remains closed and phase 8 service unchanged. Only then consider separately authorized installation/enablement.

## OVH isolated certification — 2026-12-05

Operator-provided terminal evidence, baseline d0bde4199140b02b78d3212faec85c84e470156e. The server used Node v24.21.0 rather than the CI pin v22.23.5. No production service or actual asset was modified.

- Original worker laboratory: exact source blobs and locked Pillow wheel verified; six normalizer tests passed in both prepared and isolated environments. Real TypeScript-to-UNIX-socket normalization, invalid-input rejection, foreign UID denial and socket restart passed. Native library inventory was captured; vulnerability and license review remains open.
- Maintenance laboratory V4 exposed systemd exit 226/NAMESPACE: the quoted BindPaths pair was parsed as a single path rather than distinct source and destination. The equivalent transient-unit mount passed.
- V5 removed the enclosing quotes from the BindPaths source:destination pair without weakening sandbox settings. Script SHA-256 aa0751b4274299475daf89c3cf3788fbebef014e2a7164b55201760877b2ba1f. The operator observed a correctly parsed rbind, matching filesystem inode and permissions, adjacent synthetic sentinel hidden, socket denial, seccomp and no-new-privileges checks, and successful writes only to the fixture root.
- Actual Node maintenance: existing lock rejected and fixtures preserved; expired asset and old pending file removed; live digest and recent pending retained; corrupt asset retained on rejection. Independent timer sweep and sweep after timer restart passed with no media gateway active. Both expected error exits were verified as negative tests.
- Final markers: MAINTENANCE_LITERAL_UNIT_CERTIFIED, NO_REBOOT_OR_PERMANENT_ENABLEMENT_TESTED, PRODUCTION_SNAPSHOT_UNCHANGED, ORIGINAL_SOCKET_UNCHANGED, LAB_TEMPORARY_UNITS_AND_FIXTURES_REMOVED, ISOLATED_R2_MAINTENANCE_TEST_PASSED_NO_DEPLOY_NO_PUBLICATION.

**Scope:** the V5 maintenance test used a literal service name and explicit paths, with an accelerated 15-second timer. The repository template now removes the same erroneous quotes; its %f/%i expansion and the actual five-minute calendar still require an isolated check. A timer restart is not a full host reboot. Do not mark permanent enablement or reboot recovery certified. Reconcile retained real asset roots separately, without unauthorized deletion. Continue native-library/OS and actual-runtime security review before a separate release decision.

## Retention and failure handling

The timer schedules a sweep every five minutes and persists missed calendar runs across reboot. It does not depend on the gateway service. Use one timer for each explicitly retained asset root, including former releases until reconciled, rather than automatically discovering directories. Never delete an entire release or asset root merely because it was rolled back. Check its active writer/claim state first.

The sweeper returns aggregate counts or a fixed rejection code; it never exposes identifiers, bytes, ALT text, paths or raw exceptions. Contention with live ingestion fails closed and the next scheduled sweep may succeed; a stale lock, unknown entry or corrupt record is not silently removed. Pause all writers and maintenance before manual reconciliation, document the reason and verify integrity. If the timer fails repeatedly, alert an operator; do not promise physical deletion during outages. No active publication claim may depend on these assets until its retention contract is reviewed.

The persistent worker and timer units are deliberately **not installed or enabled by the CI workflow**. CI builds the offline candidate and runs code-level tests; it does not certify target-host systemd mount/namespace behavior, current production dependencies, or actual rollback/cleanup after a restart. Those remain separate acceptance gates.
