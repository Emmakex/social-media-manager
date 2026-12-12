# Temporary systemd status boundary rehearsal

The status contract, transport and read-only journal passed CI 49019672546 at bda80eaf. The new operator smoke verifies the actual running gateway UID from its systemd MainPID, the existing dedicated broker UID and installed decoder revision. It refuses an existing status socket or unit configuration. No gateway restart or decoder activation is requested.

Run bash scripts/smm-video-status-systemd-smoke.sh from a CI-reviewed pinned checkout as ubuntu. The lab lives under /run (not /var/tmp, which would be hidden by PrivateTmp). It initializes a separate synthetic queued journal and input sentinel. Temporary units under /run/systemd/system use the proposed status socket at the fixed client endpoint and a uniquely named accepted service with lab-only code and paths. The actual broker UID must be denied a connection to the gateway-owned 0600 socket. The accepted service first proves that opening the lab database for writing and reading the lab input sentinel are denied by the systemd mount restrictions, then invokes the shared status service implementation. The actual gateway UID uses the fixed client to read the redacted queued state. A connected mutation request must receive no response. The lab database digest and sentinel bytes must remain unchanged, and the original gateway PID and disabled decoder state are checked.

Cleanup stops the temporary socket and any accepted instances before removing only the unique unit files and lab. On stop/verification failure retain the lab and lock for operator inspection. No production journal is opened or created. The fixed path is used only while the temporary status socket runs, no public tool or OAuth changes are made, and no real asset, network retrieval or publication occurs. The lab tests filesystem isolation for a synthetic input, not a fully compromised gateway or host. The first OVH attempt reached the synthetic journal setup but did not complete; see below.

Expected: VIDEO_STATUS_GATEWAY_UID_VERIFIED, VIDEO_STATUS_SYNTHETIC_JOURNAL_READY, VIDEO_STATUS_OTHER_UID_DENIED, VIDEO_STATUS_GATEWAY_QUERY_OK, VIDEO_STATUS_OS_WRITE_AND_INPUT_DENIED, VIDEO_STATUS_MUTATION_DENIED, VIDEO_STATUS_SYNTHETIC_JOURNAL_UNCHANGED, NO_GATEWAY_CHANGE, NO_REAL_VIDEO_TRANSFER, NO_PUBLICATION, VIDEO_STATUS_REHEARSAL_CLEANED.

## First OVH attempt — 2026-12-12

At revision 87dce65f721fb51d60ed5c99d1775820b4f2946f, the operator reported VIDEO_STATUS_GATEWAY_UID_VERIFIED and VIDEO_STATUS_SYNTHETIC_JOURNAL_READY, then sudo rejected the malformed argument --/usr/bin/node. VIDEO_STATUS_REHEARSAL_CLEANED was emitted. The source contained a missing space in the negative UID connection check. The command now uses a separate -- delimiter and /usr/bin/node argument, and an offline regression checks both sudo -u call sites as well as bash syntax. No permission or policy change is required. The actual cross-UID status query, write/input denial and mutation rejection have not yet been certified on OVH. The installed decoder remains the earlier staged revision; no gateway deployment or publication is requested.

## Successful OVH status rehearsal — 2026-12-12

Operator-reported successful terminal evidence at revision `7da6e4df082afb2e2a497a57d49e10dd4bb1f5bb`:

```text
VIDEO_STATUS_GATEWAY_UID_VERIFIED
VIDEO_STATUS_SYNTHETIC_JOURNAL_READY
VIDEO_STATUS_OTHER_UID_DENIED
VIDEO_STATUS_GATEWAY_QUERY_OK
VIDEO_STATUS_OS_WRITE_AND_INPUT_DENIED
VIDEO_STATUS_MUTATION_DENIED
VIDEO_STATUS_SYNTHETIC_JOURNAL_UNCHANGED
NO_GATEWAY_CHANGE
NO_REAL_VIDEO_TRANSFER
NO_PUBLICATION
VIDEO_STATUS_REHEARSAL_CLEANED
```

This confirms the synthetic cross-UID status-only socket, actual gateway UID verification, kernel-enforced read-only journal and inaccessible input sentinel, mutation rejection, unchanged synthetic journal digest and cleanup. The actual gateway process was not restarted. CI run 49020203771 was still in progress at initial verification. The temporary status endpoint has been removed. This is not a permanent status deployment or an OAuth/MCP end-to-end authorization test. The next step is permanent status-only provisioning with explicit owner-bound MCP registration, retaining disabled ingestion and publication. Real media intake, physical quota, broker lifecycle/recovery and provider upload remain unimplemented in production. No merge or deployment was performed by this documentation change.
