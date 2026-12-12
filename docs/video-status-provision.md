# Permanent status-only provisioning

The cross-UID status rehearsal passed OVH at 7da6e4df082afb2e2a497a57d49e10dd4bb1f5bb and CI 49020203771 completed successfully. The new operator action is bash scripts/smm-video-status-provision.sh activate-status-only, from a CI-reviewed pinned checkout as ubuntu. This installs only the permanent read-only status service and socket; the decoder revision remains 76b1b8dc7bd5658eddbfdcefd4509ae11a922091.

The installer verifies the live gateway UID and PID, existing dedicated non-login UID, disabled decoder and empty state, rejects preexisting status units and runtime, copies exact committed root-owned status code, initializes an empty durable journal as the dedicated user, and verifies the unit files. It starts the status socket, confirms mode 0600 and denial for the broker UID, checks an idle response with both ingestion and publication flags false, and verifies that the journal digest, empty input, gateway PID and disabled decoder state are unchanged. Only then it enables the status socket at boot. No decoder or gateway restart, owner authorization changes, or provider call is made.

The installer attempts rollback of its own newly installed status units/runtime on failure, stops accepted instances before removal, and deliberately retains any initialized database for inspection. Do not retry a failed fresh provisioning over an existing journal; inspect first. If stopping or disabling fails, the lock and files are retained for review. The workflow is not crash-atomic under SIGKILL or power loss. For a later operational stop, disable and stop only smm-video-status.socket, then verify all smm-video-status@ instances have terminated; preserve the journal. Do not delete the staged decoder or its account.

The permanent socket is local to the gateway UID, not registered in MCP. OAuth owner binding and tool exposure remain separate gates. The status-only installation does not yet include durable intake, physical quota, failure recovery, a permanent writer/controller service, real attachment transfer or publication. Boot enablement is configured, not yet tested by an actual reboot. No reboot is requested. The installer completed successfully on OVH on 2026-12-12; see the operator evidence below.

Expected: VIDEO_STATUS_FRESH_PREFLIGHT_OK, VIDEO_STATUS_EMPTY_JOURNAL_READY, VIDEO_STATUS_PERMANENT_OTHER_UID_DENIED, VIDEO_STATUS_PERMANENT_IDLE_OK, VIDEO_STATUS_PERMANENT_REVISION, VIDEO_STATUS_SOCKET_ACTIVE_ENABLED, VIDEO_STATUS_EMPTY_JOURNAL_UNCHANGED, VIDEO_DECODER_SOCKET_DISABLED, NO_GATEWAY_CHANGE, NO_REAL_VIDEO_TRANSFER, NO_PUBLICATION.

## Successful permanent status provisioning — 2026-12-12

Operator-reported successful terminal evidence at revision `9af0f8dfd4382c1c472f3adc9dc2b55a6852be3e`:

```text
VIDEO_STATUS_FRESH_PREFLIGHT_OK
VIDEO_STATUS_EMPTY_JOURNAL_READY
VIDEO_STATUS_PERMANENT_OTHER_UID_DENIED
VIDEO_STATUS_PERMANENT_IDLE_OK
VIDEO_STATUS_PERMANENT_REVISION=9af0f8dfd4382c1c472f3adc9dc2b55a6852be3e
VIDEO_STATUS_SOCKET_ACTIVE_ENABLED
VIDEO_STATUS_EMPTY_JOURNAL_UNCHANGED
VIDEO_DECODER_SOCKET_DISABLED
NO_GATEWAY_CHANGE
NO_REAL_VIDEO_TRANSFER
NO_PUBLICATION
```

GitHub Actions run 49020789792 completed successfully for that exact revision. The status socket is reported active and enabled at boot; the socket enablement symlink was created. The empty journal remained unchanged, the fixed local client returned idle, and the other UID was denied. The installed decoder remains disabled and the gateway was not restarted. This is permanent local status-only provisioning, not a public MCP tool exposure or OAuth end-to-end authorization test. No reboot test has been performed. Do not rerun fresh provisioning over this installed state. The next integration gate is an explicit opt-in, owner-authorized social_get_video_status tool using the fixed local socket, preserving existing tool and scope boundaries. Intake, storage quota, broker lifecycle/recovery, actual attachment transfer and LinkedIn upload/publication remain outside this activation.
