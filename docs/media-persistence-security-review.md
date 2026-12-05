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
| Maintenance | New independent local sweeper uses the same quota lock and record validation. Explicit root only; no scan of HOME, no network or publication tool. System timer is independent of gateway shutdown and configured to persist missed calendar events after reboot; full reboot recovery has not been tested. | Prove actual bind mount, permissions, lock collision, no credential access, restart and cleanup on isolated Linux fixture. |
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
4. Review the worker socket/service in deploy/media and the generated literal maintenance service/timer pair; install them with root:root 0644 under /etc/systemd/system only after separate authorization. Run systemd-analyze verify and inspect all expanded settings before daemon-reload. The worker's socket path intentionally matches the certified gateway path; no gateway code change is needed for the socket. Do not enable the socket or timer until the real isolated fixture certification passes.
5. For maintenance, prepare exactly one literal service/timer pair for each explicitly reviewed canonical asset root. Run the preparer as unprivileged ubuntu, not root. The root and its parent must be private directories (0700), owned by the reviewed ubuntu UID/GID, with no symlink aliases. The output must be a new directory outside the asset root, within a private operator directory. Only ASCII path components from the generator's restricted grammar are accepted; no spaces, colons, percent escapes, traversal or shell/systemd metacharacters.

   ```sh
   # EXAMPLE ONLY: replace ROOT with the separately reviewed asset root.
   ROOT=/home/ubuntu/reviewed-config/media-assets
   WORK=$(mktemp -d "$HOME/.smm-maint-review.XXXXXXXX")
   python3 -I scripts/prepare-media-maintenance-units.py --root "$ROOT" --output "$WORK/units"
   ```

   The preparer writes a deterministic pair of review-only files (0700 output directory, 0600 files), using a short name derived from the exact root SHA-256. It does not inspect or delete assets, install units, invoke systemctl or start services. It refuses to overwrite an existing output. Review the literal BindPaths source:destination pair, matching RuntimeDirectory, unchanged sandbox restrictions and actual calendar. Before separate privileged installation, revalidate the canonical source root, ensure it remains under the trusted operator's control, verify the installed Node/runtime/source paths and absence of conflicting unit names. Never install a previously unreviewed output. The original instance templates were retired because V6 failed even after its mount namespace error was fixed. The generated pair uses the certified V7 literal-path design; the generator itself still needs an exact-output target-host test.
6. On synthetic, disposable roots prove expiry at boundary, preservation of live records, digest rejection, stale pending cleanup, existing lock rejection, and no ability to read OAuth secrets or access the network. Test actual socket normalization for valid/invalid images, foreign UID denial, and the same checks after reboot. Verify the gate remains closed and phase 8 service unchanged. Only then consider separately authorized installation/enablement.

## OVH isolated certification — 2026-12-05

Operator-provided terminal evidence, baseline d0bde4199140b02b78d3212faec85c84e470156e. The server used Node v24.21.0 rather than the CI pin v22.23.5. No production service or actual asset was modified.

- Original worker laboratory: exact source blobs and locked Pillow wheel verified; six normalizer tests passed in both prepared and isolated environments. Real TypeScript-to-UNIX-socket normalization, invalid-input rejection, foreign UID denial and socket restart passed. Native library inventory was captured; vulnerability and license review remains open.
- Maintenance laboratory V4 exposed systemd exit 226/NAMESPACE: the quoted BindPaths pair was parsed as a single path rather than distinct source and destination. The equivalent transient-unit mount passed.
- V5 removed the enclosing quotes from the BindPaths source:destination pair without weakening sandbox settings. Script SHA-256 aa0751b4274299475daf89c3cf3788fbebef014e2a7164b55201760877b2ba1f. The operator observed a correctly parsed rbind, matching filesystem inode and permissions, adjacent synthetic sentinel hidden, socket denial, seccomp and no-new-privileges checks, and successful writes only to the fixture root.
- Actual Node maintenance: existing lock rejected and fixtures preserved; expired asset and old pending file removed; live digest and recent pending retained; corrupt asset retained on rejection. Independent timer sweep and sweep after timer restart passed with no media gateway active. Both expected error exits were verified as negative tests.
- Final markers: MAINTENANCE_LITERAL_UNIT_CERTIFIED, NO_REBOOT_OR_PERMANENT_ENABLEMENT_TESTED, PRODUCTION_SNAPSHOT_UNCHANGED, ORIGINAL_SOCKET_UNCHANGED, LAB_TEMPORARY_UNITS_AND_FIXTURES_REMOVED, ISOLATED_R2_MAINTENANCE_TEST_PASSED_NO_DEPLOY_NO_PUBLICATION.

**Scope:** the V5 maintenance test used a literal service name and explicit paths, with an accelerated 15-second timer. At that point the repository template removed the same erroneous quotes; the subsequent V6/V7 results below supersede its pending template/calendar check. A timer restart is not a full host reboot. Do not mark permanent enablement or reboot recovery certified. Reconcile retained real asset roots separately, without unauthorized deletion. Continue native-library/OS and actual-runtime security review before a separate release decision.

## V6/V7 follow-up — 2026-12-05

- V6 tested the corrected parameterized unit on d278466661d235a1f683b78d6ea0cb5d3b5d99f7. The escaped instance round trip and BindPaths parsing succeeded, but the normal sweep after removing the synthetic lock exited 1. The underlying application error was not established. Do not retry or relax the sandbox solely to preserve instance naming.
- V7 returned to explicit literal paths and the unchanged five-minute calendar. Operator verified script SHA-256 19e10037c1f284f15d19c8e828f2bd110dc4c493986dc7cc6348a03e4fbfbb43. The expected lock and corruption negative tests passed; the actual Node sweep exited zero, expired and old pending entries were removed, live digest and recent pending retained.
- Real timer elapsed at 17:35 UTC on 2026-12-05; after timer restart the next scheduled event was 17:40 UTC. The live synthetic asset remained intact. Final evidence: MAINTENANCE_LITERAL_AND_EXACT_CALENDAR_CERTIFIED, NO_REBOOT_OR_PERMANENT_ENABLEMENT_TESTED, PRODUCTION_SNAPSHOT_UNCHANGED, ORIGINAL_SOCKET_UNCHANGED, LAB_TEMPORARY_UNITS_AND_FIXTURES_REMOVED, ISOLATED_R2_LITERAL_CALENDAR_TEST_PASSED_NO_DEPLOY_NO_PUBLICATION.
- Decision: replace the failed @-instance templates with the review-only literal unit preparer. Keep all V7 restrictions and the real calendar. This is a new code change with generator-level tests in CI; the operator's V7 evidence certifies the literal design, not yet the exact new generator output, permanent installation or reboot recovery.

Native/runtime security findings remain open: the observed OVH Node v24.21.0 predates v24.22.3 security fixes, bundled libpng 1.6.58 matches GHSA-qvg3-h654-xq3j affected versions and libjpeg-turbo 3.2.0 requires reachability review for CVE-2026-75466. Inventory matches are not exploitability findings. Review current vendor advisories, patch provenance, native licenses and actual call paths before enabling any real ingestion; prepare reproducible patched candidates separately. No production binary replacement or real asset deletion is authorized.

## Native dependency reachability and isolated Node candidate — 2026-12-05

- The literal generator CI run 47549025749 passed core/media, including its Python tests and mandatory npm audit. Exact generated unit operation on the target host remains a separate test.
- PyPI still lists Pillow 13.0.0 as the latest published release as of this review. Keep the existing hash-pinned wheel for synthetic tests only; no unreviewed rebuild or binary substitution.
- libpng GHSA-qvg3-h654-xq3j / CVE-2026-46675 affects a specific sequential read API sequence (png_read_end before starting row reads); fixed in 1.6.59. libjpeg-turbo CVE-2026-75466 affects tj3LoadImage12/tj3LoadImage16 PNG loader APIs.
- Reviewed Pillow upstream tag 13.0.0: src/PIL/PngImagePlugin.py (blob f61a0bb37d76f325638f40a9e9e6087442866243) uses Python chunk parsing, zlib and the zip tile decoder; src/libImaging/ZipDecode.c (blob f5fab43f66eb839f199cfcf0041db32e0a498edb) uses zlib inflate. JPEG decode/encode files (blobs 476197370e9f28c3ab4d4045cda2d322eebc683f and b6771c6ec09e460b261fd3b3a347a20823d69e4e) use conventional jpeg APIs. This is source-level evidence against direct use of the two affected APIs by the reviewed PNG/JPEG paths, not proof of wheel equivalence or all transitive reachability.
- Added read-only scripts/inspect-media-native.py to inventory the exact prepared wheel's ELF SHA-256, DT_NEEDED, selected advisory-related dynamic imports/exports and packaged license filenames. It does not execute the ELF objects, use ldd or perform exploit tests. CI runs it after the locked wheel preparation. Static/indirect calls, native dependency patch provenance, license texts and other advisories require further review; no automatic security clearance.
- Node 24.23.0 LTS (2026-11-30) is an isolated compatibility candidate, not a production upgrade. Official release page https://nodejs.org/en/blog/release/v24.23.0 lists Linux x64 tar.xz SHA-256 2fc22187ff0f84142061112bb34fa8e1f5161172f0735b8aa98ba45917fa2369. CI verifies that digest and extracts only bin/node to a fresh temporary directory, runs maintenance/runtime/SDK/public-mode integration tests, then removes the directory. Existing CI Node 22.23.5 remains pinned. Published checksum comparison is not an independent GPG verification. No target-host binary replacement.
- Official Node security announcement https://nodejs.org/es/blog/vulnerability/december-2026-security-releases (updated Dec 2) schedules high-severity fixes for 22.x and 24.x on or shortly after Dec 9, 2026. Re-check actual release and advisories before target-host or production runtime approval. Do not treat 24.23.0 as final security-cleared runtime.

## Retention and failure handling

The timer schedules a sweep every five minutes and persists missed calendar runs across reboot. It does not depend on the gateway service. Use one timer for each explicitly retained asset root, including former releases until reconciled, rather than automatically discovering directories. Never delete an entire release or asset root merely because it was rolled back. Check its active writer/claim state first.

The sweeper returns aggregate counts or a fixed rejection code; it never exposes identifiers, bytes, ALT text, paths or raw exceptions. Contention with live ingestion fails closed and the next scheduled sweep may succeed; a stale lock, unknown entry or corrupt record is not silently removed. Pause all writers and maintenance before manual reconciliation, document the reason and verify integrity. If the timer fails repeatedly, alert an operator; do not promise physical deletion during outages. No active publication claim may depend on these assets until its retention contract is reviewed.

The persistent worker and timer units are deliberately **not installed or enabled by the CI workflow**. CI builds the offline candidate and runs code-level tests; it does not certify target-host systemd mount/namespace behavior, current production dependencies, or actual rollback/cleanup after a restart. Those remain separate acceptance gates.
