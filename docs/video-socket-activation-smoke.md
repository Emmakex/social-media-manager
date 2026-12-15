# Temporary decoder socket activation rehearsal

The previous OVH broker smoke passed but used operator sudo to launch a transient decoder. Run the new activation mode from a CI-reviewed pinned checkout: bash scripts/smm-video-sandbox-smoke.sh activation. This is a synthetic-only rehearsal, not permanent installation.

It materializes the same validated native dependency closure in a disposable chroot, creates uniquely named temporary copies of the proposed systemd units under /run/systemd/system, verifies them with systemd-analyze, and starts only the temporary socket (never enables it at boot). The test substitutes nobody/nogroup (UID/GID 65534) as the temporary socket owner rather than creating a permanent account. The ordinary operator UID must be denied access; the test client running as nobody invokes the decoder via the socket with no sudo command inside the client. Initial setup and cleanup use existing operator sudo. The shared nobody account is for the harmless synthetic fixture only, not a production trust boundary. The decoder uses DynamicUser, private network, fixed read-only synthetic input and the original resource restrictions.

The accepted stream uses request EOF followed by a canonical receipt. The decoder reads fd 0 via a read-only stream rather than a duplex stdin wrapper to avoid closing the shared socket write side. Tests verify the exact size/hash, native decode and host digest. The cleanup stops the temporary socket and instances, verifies no active/transitioning unit remains, removes only the unique unit files and reloads systemd. If cleanup is blocked, retain the lab for operator inspection. No production service restart, permanent user, new sudo grant, actual attachment or LinkedIn operation is introduced.

Expected markers: VIDEO_SOCKET_OTHER_UID_DENIED, VIDEO_SOCKET_ACTIVATION_DECODE_OK, VIDEO_SOCKET_ACTIVATION_DIGEST_OK, VIDEO_SOCKET_ACTIVATION_HOST_DIGEST_OK, VIDEO_SANDBOX_HOST_DIGEST_OK, NO_GATEWAY_CHANGE, NO_REAL_VIDEO_TRANSFER, NO_PUBLICATION, VIDEO_ACTIVATION_TEMP_UNITS_REMOVED. The accepted-socket execution passed the synthetic OVH rehearsal at the revision recorded below. The test does not certify the permanent broker account, asset immutability against a trusted broker, quotas or gateway authorization.

## OVH result — 2026-12-12

Operator-reported terminal evidence at revision `191aa42f48bf71d4c9febb5b1101deb8edd400a2`:

```text
VIDEO_HOST_DEPENDENCY_PREFLIGHT_OK
VIDEO_PRIVATE_NATIVE_FILES_READY=216
VIDEO_PRIVATE_LOADER_CACHE_READY
VIDEO_SYNTHETIC_FIXTURE_READY
VIDEO_SOCKET_OTHER_UID_DENIED
VIDEO_SOCKET_ACTIVATION_DECODE_OK
VIDEO_SOCKET_ACTIVATION_DIGEST_OK
VIDEO_SOCKET_ACTIVATION_HOST_DIGEST_OK
VIDEO_SANDBOX_HOST_DIGEST_OK
NO_GATEWAY_CHANGE
NO_REAL_VIDEO_TRANSFER
NO_PUBLICATION
VIDEO_ACTIVATION_TEMP_UNITS_REMOVED
```

Systemd warned: "Special user nobody configured, this is not safe!" The warning is valid: nobody is shared and not a production security boundary. Its use was confined to the synthetic rehearsal. Production provisioning must use the dedicated non-login smm-video-broker account, without sudo or unrelated group memberships. The positive test verifies socket access denial for the operator UID, accepted-stream execution and fixture digest preservation, not comprehensive UID isolation, persistent provisioning or real-media processing. CI run 49016076735 was still in progress at the initial verification. No merge or permanent activation.
