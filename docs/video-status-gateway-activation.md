# Gateway video status opt-in activation

The exact status integration revision 9fcfe1a11d1d89feeeba820134f79d5d7d52d512 passed CI 49021721801. The comparison against the installed video reference baseline 88ad51737dc04263b683021c3ebe28c6b3c507cc shows no package/lock changes and four modified existing source modules (resource authorization, HTTP registration, public runtime and the pure offline LinkedIn video contract). Other source additions are offline candidates or the new status adapter/transport. No merge is performed.

From a reviewed checkout, the operator runs bash scripts/smm-video-status-gateway-activate.sh. The script refuses unexpected active gateway revision, process arguments, working directory, dirty tracked source or unexpected existing override. It verifies the permanent status socket and disabled decoder. It stages the exact tested candidate in a fresh private directory, installs the existing locked dependencies without lifecycle scripts, runs TypeScript checks and relevant HTTP/transport tests, and checks the actual local idle response. It snapshots local OAuth protected resource metadata and anonymous denial, arms an independent 15-minute user systemd rollback before installing one new override, and restarts only the gateway. Existing configuration and credentials are reused in place, not copied. It verifies the new process command, exact metadata continuity, anonymous 401, and status/decoder socket state. The earlier reference mode and existing image/text publication behavior remain part of the reviewed integration, not yet authenticated in the new production process.

The rollback removes only the exact newly created override and restarts the previous configuration. Do not stop the timer until the actual connected MCP exposes exactly the additional status tool, returns idle with ingestion/publication false, and the existing reference/status tools remain available. Record the printed timer and state path. On a conflict or restart failure, inspect locally and recover using the retained previous release and systemd configuration; do not overwrite unrelated overrides. The transient rollback timer is not a power-loss/reboot guarantee. A preflight mismatch is a hard stop, not permission to loosen the expected baseline. This activation intentionally restarts the gateway briefly; the decoder and permanent status socket are not restarted. No provider operation, real file retrieval or new OAuth scope is enabled. The first OVH invocation stopped before reporting a verified baseline; see below.

Expected: VIDEO_STATUS_GATEWAY_BASELINE_VERIFIED, VIDEO_STATUS_LOCAL_IDLE_VERIFIED, VIDEO_STATUS_ROLLBACK_ARMED, VIDEO_STATUS_GATEWAY_MODE_ACTIVE, VIDEO_STATUS_OAUTH_METADATA_UNCHANGED, VIDEO_STATUS_ANONYMOUS_DENIED, ROLLBACK_TIMER, STATE, NO_NEW_OAUTH_SCOPES, NO_REAL_VIDEO_TRANSFER, NO_PUBLICATION.

## First activation attempt — 2026-12-12

The operator reported no output from the activation script at 64adfbfeadbfebc0e517588601b8a395a18e5324. CI 49022491591 passed. No baseline, rollback or activation markers were observed; activation is not certified. The original script uses silent shell assertions before staging. The updated script labels those checks and reports the failing stage and exit status without printing command lines, private configuration or tokens. Run the new script with preflight-only first; this mode exits before staging, dependency installation, rollback scheduling, override changes or gateway restart. It acquires only the existing operator lock. Do not retry activation or relax the baseline until the failed check is identified. No production modification is recorded from this report.

## Preflight diagnosis — 2026-12-12

The operator ran preflight-only at 684f042224f4648dd90ae64093b953a393e66796 and received VIDEO_STATUS_ACTIVATION_FAILED_AT=gateway-node RC=1. The checks before that stage passed, including live gateway and status socket, disabled decoder, exact old source revision, clean tracked source, absence of untracked source and six process arguments. The failing predicate requires argv[0] to equal /usr/bin/node and argv[1] to equal --experimental-strip-types. This report does not determine which operand differs. Inspect the running executable identity and the first two arguments only, with bounded/redacted output; do not dump the process environment, private configuration, or all arguments. Do not change Node, loosen the runtime baseline, restart, or activate until the actual invocation is established. No deployment occurs in preflight-only mode.

## Private Node runtime confirmed — 2026-12-12

The operator's read-only audit identified the actual running executable and argv[0] as /home/ubuntu/smm-node-dec09.D9Z61uVl/node-v24.24.0-private/node, argv[1] as --experimental-strip-types, and the separate system Node as v24.21.0. The process remained active. The original hard-coded system executable was incorrect. The revised installer pins the observed private path and verifies that it is canonical, executable, not a symlink, owned by root or the operator, not group/world writable, identical by inode to /proc/PID/exe, and reports v24.24.0. It uses this same runtime for staging checks and the new ExecStart, verifies its digest and running executable before and after the switch, and leaves system Node untouched. This verifies continuity of the observed local binary, not a new supply-chain attestation. Absolute/relative entrypoint resolution is also corrected. Re-run preflight-only first, then activate only if the preflight succeeds and CI is green. No new deployment has been executed yet.

## Exact source manifest correction — 2026-12-12

The operator ran the revised preflight at 1fff5a746ae87bf620b2f894ac4965062d0566d4 and reported VIDEO_STATUS_PRIVATE_NODE_VERIFIED followed by VIDEO_STATUS_UNREVIEWED_EXISTING_SOURCE_CHANGE. The exact GitHub comparison from 88ad51737dc04263b683021c3ebe28c6b3c507cc to 9fcfe1a11d1d89feeeba820134f79d5d7d52d512 contains 26 source paths: 22 additions and four modifications. The earlier guard omitted src/providers/linkedin-rest-video-contract.ts, which was already reviewed as the explicit offline large profile (160 MiB); its default remains 20 MiB, and the module performs no provider calls. The status framing import chain indirectly uses its size constant. The corrected guard matches the complete sorted source manifest with rename detection disabled, rejects all deviations (including unexpected additions), and pins the original and candidate contract blob SHAs. It prints only the differing source paths on mismatch. The gateway target revision and runtime are unchanged. No activation or provider operation occurred in the failed preflight. Run the new preflight and activate only on success and green installer CI.

## First real switch and rollback — 2026-12-13

Operator output for installer revision 4f1369743ddcd84c0688a02a40fcc8d70c1c74dc: preflight passed, private Node and exact manifest verified, npm ci installed 110 packages, TypeScript passed, all nine targeted tests passed, local idle verified and rollback armed. After the gateway restart curl reported connection refused at 127.0.0.1:18081, a generic stage-release error occurred, and VIDEO_STATUS_GATEWAY_ROLLED_BACK was emitted. CI 49023795225 completed successfully. The single curl error does not prove a persistent startup failure; a later assertion may have failed. The rollback marker proves the previous configuration restart was reported active, not independently verified HTTP readiness. The updated installer distinguishes each post-switch stage, verifies effective working directory before restart, allows bounded startup polling (90-second target; one HTTP probe may overrun), and reports only fixed diagnostic markers and safe service properties when readiness fails. No change to the tested gateway target revision, scope, private Node or decoder state. Before another switch, inspect the prior journal markers and verify old gateway HTTP readiness. No real video transfer or publication was reported.

## Recovery verified — 2026-12-13

The operator's read-only recovery check returned Result=success, NRestarts=0, ExecMainStatus=0, ActiveState=active, SubState=running, local protected-resource metadata HTTP=200, seven PUBLIC_CONNECTION_LOOPBACK_READY markers and no matched failure markers in the queried 24-hour journal excerpt. The permanent video status socket was active and the decoder socket inactive. NO_SERVICE_CHANGES was reported. This verifies recovery and current HTTP readiness, not the precise cause of the earlier switch failure. Installer revision d5e539ca39b1e02e7272511d541b4bf594fba7d5 passed CI 49082440183. The next controlled switch may use that exact reviewed installer, retaining all checks and timed rollback. Do not cancel rollback until authenticated MCP acceptance succeeds. No real video transfer or publication.

## Effective systemd working-directory rejection — 2026-12-13

The operator ran d5e539ca39b1e02e7272511d541b4bf594fba7d5: private Node, exact manifest, baseline, TypeScript, all nine targeted tests, and local idle passed. Rollback was armed; the installer then reported effective-working-directory RC=1 and VIDEO_STATUS_GATEWAY_ROLLED_BACK. The candidate restart had not yet been requested at that failed stage. The old rollback implementation nevertheless restarted the previous service. This proves an effective configuration mismatch, not a Node or application failure. A later existing drop-in or a different loaded user-unit directory is a plausible explanation; the exact local filename is not yet observed.

The revised installer reads the manager's actual DropInPaths, requires an existing canonical writable service-specific user directory, and chooses a new unique filename lexically after every loaded drop-in. Existing overrides are never modified. The original list must remain unchanged before installing; after reload the loaded list must equal the original plus exactly the new file. Both effective WorkingDirectory and ExecStart must match the pinned candidate before requesting a restart. If these checks fail, rollback removes only the candidate override, reloads the old configuration, verifies the old working directory and original PID, and does not restart the gateway unless a candidate restart had already been requested. The earlier runtime, reviewed commit, scopes and sockets are unchanged. Static regressions cover the new guards; the actual OVH precedence and new activation remain to be verified. No upload or publication occurred.

## Successful gateway status activation — 2026-12-13

Operator-reported successful activation using installer f46efee75ed7887899300a194abe4d4fdef5da5a (CI 49084182891 success), deploying reviewed gateway revision 9fcfe1a11d1d89feeeba820134f79d5d7d52d512. The observed prior override basename was zzzzzzzzz-video-reference-smm-video-restore-1797090006-3781444.conf, confirming why the earlier fixed-name override could lose precedence. The new installer verified effective override, listener readiness, private Node continuity, unchanged OAuth metadata and anonymous denial. TypeScript and all nine targeted tests passed. Operator output:

```text
VIDEO_STATUS_DROPIN_PRECEDENCE_PLAN_OK
VIDEO_STATUS_PRIVATE_NODE_VERIFIED
VIDEO_STATUS_EXACT_SOURCE_MANIFEST_VERIFIED
VIDEO_STATUS_GATEWAY_BASELINE_VERIFIED
VIDEO_STATUS_LOCAL_IDLE_VERIFIED
VIDEO_STATUS_ROLLBACK_ARMED
VIDEO_STATUS_EFFECTIVE_OVERRIDE_VERIFIED
VIDEO_STATUS_GATEWAY_LISTENER_READY
VIDEO_STATUS_PRIVATE_NODE_UNCHANGED
VIDEO_STATUS_GATEWAY_MODE_ACTIVE
VIDEO_STATUS_OAUTH_METADATA_UNCHANGED
VIDEO_STATUS_ANONYMOUS_DENIED
NO_NEW_OAUTH_SCOPES
NO_REAL_VIDEO_TRANSFER
NO_PUBLICATION
```

This confirms the candidate process started and passed local checks, with the independent rollback timer armed at the time of the report. The ChatGPT connector still advertises its previous eleven tools in this session; the new status tool has not yet been invoked with the real connected identity. Refresh tool discovery and validate authenticated status and continued availability of the prior tools before stopping the rollback timer. If the timer has already fired, do not claim the new mode remains active; inspect current state first. No merge, ingestion, provider upload or publication occurred.

## Authenticated MCP acceptance — 2026-12-13

After the operator refreshed the connected Social Media Manager tool discovery, the session advertised exactly twelve tools: the previous eleven names (four text, six image and the existing video reference diagnostic) plus social_get_video_status. The actual connected invocation of social_get_video_status with an empty object returned:

```json
{"state":"idle","ingestionEnabled":false,"publicationEnabled":false}
```

This confirms the authenticated status read through the production gateway and private status socket. Discovery continuity of the previous eleven tools is confirmed; no additional invocation of the image, text or video reference operations was performed during this acceptance check. No real video was downloaded, uploaded or published. The operator must now verify the exact active candidate and stop the specific independent rollback timer to retain the deployment; timer cancellation has not yet been observed. Durable video intake, recovery and LinkedIn upload/publication remain separate work.

## Permanent activation confirmed — 2026-12-13

Operator verified the active gateway working directory, exact deployed revision 9fcfe1a11d1d89feeeba820134f79d5d7d52d512 and --multimedia-video-status mode, stopped the exact activation rollback timer, verified it inactive and verified the permanent local status socket active. Reported markers: VIDEO_STATUS_MCP_PERMANENT_ACTIVE, VIDEO_STATUS_ROLLBACK_CANCELLED, NO_NEW_OAUTH_SCOPES, NO_PUBLICATION. A subsequent real connected social_get_video_status call again returned {"state":"idle","ingestionEnabled":false,"publicationEnabled":false}. The status deployment is retained; no reboot test has been performed. No media intake, provider upload, publication or merge. Next development gate: safe private intake, exclusive storage ownership, durable lifecycle/recovery and end-to-end synthetic transfer before a real MP4 is retrieved.
