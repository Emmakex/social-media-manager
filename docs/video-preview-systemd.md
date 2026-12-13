# Preview systemd candidate

Adds a dedicated accepted-stream socket and broker service template with read-only mounts, no home access, no external network, no provider credentials, bounded resources and an exclusive nonblocking shared broker flock. The mount guard explicitly distinguishes read-only preview from the existing writer (default unchanged). The accepted descriptor uses the existing EAGAIN-aware input adapter and bounded partial output writes.

These templates are NOT installed or activated. A root-owned exact-source installation, systemd namespace/mount/flock verification on OVH, ACL denial from unrelated UID, real browser MP4 playback and gateway composition remain required. Do not start the socket until those prerequisites are verified. No changes to existing intake/status/decoder units, grants, production journal or publication. A checksum is not authentication; socket ACL and trusted process boundaries are essential.
