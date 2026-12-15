# Fresh dedicated video decoder staging

The accepted-socket synthetic test on OVH passed at 191aa42f. The staging candidate now uses a fresh dedicated non-login system user smm-video-broker, with a locked password, private primary group and no new sudo rule. It refuses existing accounts, paths and units rather than replacing them. Run only from a reviewed pinned checkout after CI as the existing unprivileged OVH operator: bash scripts/smm-video-decoder-provision.sh stage.

The installer materializes the same verified native library closure under /opt/smm-video-decoder/root, copies exact committed decoder modules and installs the two systemd unit files under /etc/systemd/system. A private state directory /var/lib/smm-video-broker is reserved for the dedicated user. It runs one two-second synthetic fixture through the real fixed socket as that user, tests that the ordinary operator UID is denied, and verifies the original hash. It then stops the socket and decoder instances, checks they are inactive, removes the fixture and records the exact staged revision. The socket remains disabled at boot and inactive; this is a staged installation, not production activation. No broker daemon, gateway restart, real attachment or provider operation is performed. systemd daemon-reload reads unit files but is not a service restart.

On a handled failure the installer stops the decoder before removing newly created paths/units/account. If termination or cleanup cannot be verified it fails closed and leaves the lab/lock for manual inspection. It does not claim crash-atomic installation under SIGKILL or host reboot. Do not retry blindly if the lock or partial stage remains. To withdraw a successful unused stage, use the same pinned checkout: bash scripts/smm-video-decoder-retire.sh retire-unused-stage. Retirement refuses active/enabled units, mismatched revision or unit contents, account processes, mounted trees, or any broker state beyond the empty input directory. It does not recursively delete broker data. Once actual jobs exist, use a separately reviewed migration/retirement procedure.

Before real media, verify native package patch status and stage evidence, create the dedicated broker lifecycle and owner-bound gateway IPC, enforce immutable input, disk quota and durable cleanup, and test recovery. No public socket access or automatic provider upload is introduced. The initial provisioning attempt ran on OVH and stopped at the sudo-policy gate; see below.

## First provisioning attempt — 2026-12-12

At revision 482b79c35993f2008835034d748d8968ba7a7b14, CI 49016868986 succeeded and the operator reported:

```text
VIDEO_PROVISION_FRESH_PREFLIGHT_OK
VIDEO_HOST_DEPENDENCY_PREFLIGHT_OK
VIDEO_ACCOUNT_SUDO_DENIED_PREFLIGHT
VIDEO_PROVISION_ROLLED_BACK
```

The original gate received a successful sudo policy listing but discarded its output. This is not sufficient to diagnose the exact rule or distinguish policy behavior from an operator-context issue. No decoder units or runtime paths had yet been created. The new gate validates sudoers syntax, queries the effective account policy from root, and accepts only exit code 1 with the explicit account-specific denial message under the C locale. Exit code 0 or any ambiguous error retains the hard stop and rollback. It logs classification only, not potentially sensitive policy command arguments. The account/group absence preflight now uses explicit conditionals rather than relying on negated commands with errexit. No sudoers policy modification or permission grant is made. Do not retry repeatedly if the corrected gate reports a listed or unverified policy; inspect effective host rules locally first.

## Second staging attempt — 2026-12-12

The operator reported that revision a95d5537246a283671d667e128252459c10cd651 reached VIDEO_ACCOUNT_SUDO_POLICY_RC=0 and VIDEO_ACCOUNT_SUDO_POLICY_LISTED, then VIDEO_PROVISION_ROLLED_BACK. The root-context query lists a matching policy. The exact policy remains unknown: a successful listing may include deny entries as well as grants. Do not equate the return code alone with unrestricted sudo, or relax the gate. Before any further provisioning attempt, inspect the effective long-format sudo listing locally for the exact freshly created, locked account and its primary group, using an operator-controlled diagnostic that removes the temporary account afterward. Do not execute any command as the target via sudo, change sudoers, disclose host policy details in this public repository, or activate services. Only after resolving the actual policy should the provisioning check be revised or the host's policy be changed through separate review. No production deployment is certified.

## Local sudo audit — 2026-12-12

The operator recreated the locked non-login account temporarily, confirmed only its private primary group, verified sudoers syntax, and ran the long-format sudo listing from a privileged shell. It explicitly reported that smm-video-broker is not allowed to run sudo. The temporary account was removed; no sudoers or service changes occurred. This resolves the apparent privilege grant in the earlier short-format listing for that audited account. The audit command suppressed the exit code, so it does not establish the numeric status of the long-format query. The installer now uses the long-format query in a clean privileged environment, requires status 1 and the exact account-specific denial message, and otherwise retains the hard stop. This revised invocation must still be verified on OVH. No privileged command is executed on behalf of the target account, and no policy exemption is added.

## Third staging attempt — 2026-12-12

The operator reported that 7ab534406ae62adddae58d686066824a72803852 again returned VIDEO_ACCOUNT_SUDO_POLICY_RC=0, VIDEO_ACCOUNT_SUDO_POLICY_LISTED and VIDEO_PROVISION_ROLLED_BACK. The earlier manual audit explicitly denied privileges. A root query using sudo -l -U may return zero despite an explicit target denial (the command successfully lists the target policy). The classifier now accepts only an exact single denial message for the fixed account and current short or full hostname, with status 0 or 1; an actual grant, mixed output, wrong user/host, blank output, or unexpected status remains blocked. No sudoers change. The new policy-selftest mode runs entirely without sudo and includes both status variants and negative cases; the core CI invokes it. The revised installer must still be verified on OVH. The actual captured output of the failed installer was not retained, so the exact cause remains subject to confirmation at the next run.

## Successful dedicated decoder staging — 2026-12-12

The operator reported successful staging at revision `76b1b8dc7bd5658eddbfdcefd4509ae11a922091`:

```text
VIDEO_SUDO_POLICY_SELFTEST_OK
VIDEO_PROVISION_FRESH_PREFLIGHT_OK
VIDEO_HOST_DEPENDENCY_PREFLIGHT_OK
VIDEO_ACCOUNT_SUDO_POLICY_RC=0
VIDEO_ACCOUNT_NO_SUDO_VERIFIED
VIDEO_DEDICATED_ACCOUNT_READY
VIDEO_PRIVATE_NATIVE_FILES_READY=216
VIDEO_OPERATOR_UID_DENIED
VIDEO_DEDICATED_UID_DECODE_OK
VIDEO_DECODER_STAGED_REVISION=76b1b8dc7bd5658eddbfdcefd4509ae11a922091
VIDEO_DECODER_SOCKET_DISABLED
VIDEO_SYNTHETIC_INPUT_REMOVED
NO_GATEWAY_CHANGE
NO_REAL_VIDEO_TRANSFER
NO_PUBLICATION
```

This confirms the corrected strict sudo denial classifier on the actual host, fresh dedicated account, installed decoder runtime, successful synthetic fixed-endpoint decoding, operator UID denial and disabled end state. CI run 49018102489 was still in progress at initial verification. The staged revision remains the exact original commit above, not this subsequent documentation commit. No permanent broker daemon, owner-bound gateway IPC, real media intake, provider transfer or publication is certified. No reboot persistence test was performed. Do not rerun fresh provisioning over the existing installation; retain the staged revision for subsequent integration and use the exact pinned revision for unused-stage retirement if necessary.
