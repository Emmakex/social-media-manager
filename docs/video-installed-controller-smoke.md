# Installed decoder controller rehearsal

Run only from a reviewed pinned checkout after CI as the existing unprivileged OVH operator: bash scripts/smm-video-installed-controller-smoke.sh. This test assumes the successful staged decoder revision 76b1b8dc7bd5658eddbfdcefd4509ae11a922091, the exact installed unit files, decoder modules, private dedicated account and empty state. It refuses to overwrite an existing job, asset, enabled socket or busy account. It does not reinstall the decoder.

The rehearsal generates a trusted two-second MP4 and copies it to the fixed installed input path. It starts the existing disabled socket temporarily and invokes the new fixed-input controller as the dedicated user using root-owned committed code. The controller derives the digest and size from the actual fixed input; a separate private journal in the temporary lab records the one durable claim and verified decoder receipt. The smoke rejects duplicate execution and reopens that journal to verify persistence. The operator checks byte-for-byte equality with the original synthetic fixture.

Cleanup must independently stop the socket and decoder instances before deleting the synthetic input and the temporary journal. On termination uncertainty retain the fixture, lab and lock. The disabled, empty installed stage is restored; no permanent job database is created. Existing operator sudo is used only for setup/cleanup and launching the unprivileged test client, not within the controller. No gateway changes, actual attachment, provider calls, quota or production broker daemon are introduced. This is an operator-only positive synthetic rehearsal and does not prove crash recovery or durable operation across OS reboot.

Expected: VIDEO_INSTALLED_STAGE_VERIFIED, VIDEO_INSTALLED_CONTROLLER_DECODE_OK, VIDEO_INSTALLED_CONTROLLER_DUPLICATE_DENIED, VIDEO_INSTALLED_CONTROLLER_DURABLE_RECEIPT_OK, VIDEO_INSTALLED_CONTROLLER_HOST_DIGEST_OK, VIDEO_PRODUCTION_JOURNAL_UNCHANGED, VIDEO_DECODER_SOCKET_DISABLED, NO_GATEWAY_CHANGE, NO_REAL_VIDEO_TRANSFER, NO_PUBLICATION, VIDEO_CONTROLLER_REHEARSAL_CLEANED. The rehearsal passed on OVH at the exact revision recorded below.

## OVH result — 2026-12-12

Operator-reported successful terminal evidence at revision `207de98571ee242cc99ecd22495d79f9d0932249`:

```text
VIDEO_INSTALLED_STAGE_VERIFIED
VIDEO_INSTALLED_CONTROLLER_DECODE_OK
VIDEO_INSTALLED_CONTROLLER_DUPLICATE_DENIED
VIDEO_INSTALLED_CONTROLLER_DURABLE_RECEIPT_OK
VIDEO_INSTALLED_CONTROLLER_HOST_DIGEST_OK
VIDEO_PRODUCTION_JOURNAL_UNCHANGED
VIDEO_DECODER_SOCKET_DISABLED
NO_GATEWAY_CHANGE
NO_REAL_VIDEO_TRANSFER
NO_PUBLICATION
VIDEO_CONTROLLER_REHEARSAL_CLEANED
```

This confirms the positive synthetic integration of the fixed-input controller, dedicated UID, installed systemd decoder and temporary SQLite journal, including duplicate rejection and receipt persistence after reopening. The temporary test state was removed and the installed decoder socket returned to disabled. CI run 49019048782 was still in progress at initial verification. The controller is not yet a deployed daemon; owner-bound gateway IPC, durable intake, physical quota, independently verified failure recovery, reboot tests and LinkedIn upload/publication remain outside this result. The installed decoder revision remains 76b1b8dc7bd5658eddbfdcefd4509ae11a922091. Do not repeat fresh provisioning.
