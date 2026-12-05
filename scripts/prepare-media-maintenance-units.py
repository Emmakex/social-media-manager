#!/usr/bin/env python3
# Copyright (c) 2026 Eduardo Yauri. All rights reserved.
"""Generate review-only literal systemd units for one explicit private store."""
import argparse
import hashlib
import os
from pathlib import Path
import pwd
import re
import stat

HOME = Path("/home/ubuntu")
SEGMENT = re.compile(r"[A-Za-z0-9._-]{1,64}", re.ASCII)

SERVICE = """[Unit]
Description=SMM offline asset maintenance for an explicitly registered private root

[Service]
Type=oneshot
User=ubuntu
Group=ubuntu
ExecStart=/usr/bin/node --experimental-strip-types /opt/smm-media-maintenance/src/runtime/media-maintenance.ts "/run/{name}/media-assets"
UMask=0077
NoNewPrivileges=yes
PrivateNetwork=yes
PrivateTmp=yes
PrivateDevices=yes
ProtectSystem=strict
ProtectHome=tmpfs
# Bind only the explicitly registered asset directory, never the OAuth config.
RuntimeDirectory={name}
RuntimeDirectoryMode=0700
BindPaths={root}:/run/{name}/media-assets
InaccessiblePaths=-/var/lib/docker -/var/lib/containerd -/run/docker.sock -/run/containerd
SystemCallFilter=~socket socketpair
SystemCallErrorNumber=EPERM
ProtectKernelTunables=yes
ProtectKernelModules=yes
ProtectControlGroups=yes
RestrictNamespaces=yes
RestrictSUIDSGID=yes
RestrictAddressFamilies=AF_UNIX
CapabilityBoundingSet=
LimitCORE=0
MemoryMax=256M
MemorySwapMax=0
TasksMax=32
TimeoutStartSec=90s
"""
TIMER = """[Unit]
Description=SMM persistent five-minute private asset maintenance

[Timer]
OnCalendar=*-*-* *:00/5:00
Persistent=true
AccuracySec=30s

[Install]
WantedBy=timers.target
"""

def checked_path(raw):
    if not isinstance(raw, str) or len(raw) > 240 or not raw.startswith(str(HOME) + "/"):
        raise ValueError("absolute registered path under /home/ubuntu required")
    parts = raw.split("/")[1:]
    if any(p in (".", "..") or not SEGMENT.fullmatch(p) for p in parts):
        raise ValueError("unsafe literal path")
    path = Path(raw)
    if str(path) != raw or HOME not in path.parents:
        raise ValueError("noncanonical literal path")
    return path

def check_private_directory(path, uid, gid):
    s = path.lstat()
    if (not stat.S_ISDIR(s.st_mode) or stat.S_IMODE(s.st_mode) != 0o700
            or s.st_uid != uid or s.st_gid != gid or path.resolve(strict=True) != path):
        raise ValueError("unsafe private directory")

def render_units(root):
    path = checked_path(root)
    if path.name != "media-assets":
        raise ValueError("registered root must be named media-assets")
    # Deterministic short names, never derive a unit name from an escaped path.
    name = "smm-media-maintenance-" + hashlib.sha256(root.encode("ascii")).hexdigest()[:32]
    return {name + ".service": SERVICE.format(name=name, root=root),
            name + ".timer": TIMER}

def prepare(root, output):
    units = render_units(root)
    account = pwd.getpwnam("ubuntu")
    if os.getuid() != account.pw_uid or os.getuid() == 0 or account.pw_dir != str(HOME):
        raise ValueError("generate only as unprivileged ubuntu on the reviewed target")
    root_path, dest = checked_path(root), checked_path(output)
    if root_path == dest or root_path in dest.parents:
        raise ValueError("output must be outside the asset store")
    for path in (root_path.parent, root_path, dest.parent):
        check_private_directory(path, account.pw_uid, account.pw_gid)
    os.umask(0o077)
    dest.mkdir(mode=0o700)  # exclusive; never overwrite existing files
    created = []
    try:
        for name, content in units.items():
            path = dest / name
            with path.open("x", encoding="ascii", newline="\n") as f:
                created.append(path)
                f.write(content)
                f.flush()
                os.fsync(f.fileno())
        return sorted(units)
    except BaseException:
        for path in created:
            path.unlink()
        dest.rmdir()
        raise

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", required=True, help="exact existing private media-assets root")
    parser.add_argument("--output", required=True, help="new directory under private operator path")
    args = parser.parse_args()
    try:
        for name in prepare(args.root, args.output):
            print(name)
    except (OSError, ValueError, KeyError):
        parser.exit(1, "MEDIA_MAINTENANCE_UNIT_PREPARATION_REJECTED\n")
    print("MEDIA_MAINTENANCE_UNITS_PREPARED_NO_INSTALL_NO_DEPLOY")

if __name__ == "__main__":
    main()
