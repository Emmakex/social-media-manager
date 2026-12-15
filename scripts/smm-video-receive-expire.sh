#!/usr/bin/env bash
# Copyright (c) 2026 Eduardo Yauri. All rights reserved.
# Root-owned expiry helper for a single receive-only window. Never delete media.
set -Eeuo pipefail
umask 077
export LC_ALL=C SYSTEMD_PAGER=cat
[[ "$(id -u)" == 0 && "$(hostname -s)" == kairoseth-devops-01 && "$#" == 0 ]]
state=/run/lock/smm-video-decoder-provision
[[ "$(realpath -e "$state")" == "$state" && "$(stat -c '%u:%a:%F' "$state")" == 0:700:directory ]]
[[ "$(realpath -e "$0")" == "$state/expire.sh" ]]
exec 9>"$state/cleanup.lock"
flock -n 9
# Close the listener first. Existing accepted workers are stopped after the
# exact independent authority is revoked. No journal or input is touched.
systemctl stop smm-video-intake.socket
failed=0
/usr/bin/python3 - "$state" <<'PY' || failed=1
import os,stat,sys
from pathlib import Path
root=Path(sys.argv[1])
p=Path('/etc/smm-video-intake/video-intake-approval.json')
d=os.lstat(p.parent)
assert d.st_uid==0 and stat.S_ISDIR(d.st_mode) and stat.S_IMODE(d.st_mode)==0o755
assert p.parent.resolve()==p.parent
try:s=os.lstat(p)
except FileNotFoundError:sys.exit(0)
assert stat.S_ISREG(s.st_mode) and s.st_uid==0 and s.st_nlink==1 and stat.S_IMODE(s.st_mode)==0o444
assert p.read_bytes()==(root/'approval.expected').read_bytes()
again=os.lstat(p)
assert (s.st_dev,s.st_ino,s.st_ctime_ns)==(again.st_dev,again.st_ino,again.st_ctime_ns)
p.unlink()
fd=os.open(p.parent,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW)
try:os.fsync(fd)
finally:os.close(fd)
PY
instances="$(systemctl list-units --plain --no-legend --state=active,activating,deactivating 'smm-video-intake@*.service')"
while read -r name _; do
  [[ -z "$name" ]] && continue
  [[ "$name" == smm-video-intake@*.service ]]
  systemctl stop "$name"
done <<< "$instances"
[[ -z "$(systemctl list-units --plain --no-legend --state=active,activating,deactivating smm-video-intake.socket 'smm-video-intake@*.service')" ]]
# Only remove the exact policy created for this window, as its owning UID.
digest="$(sha256sum "$state/policy.expected" | cut -d' ' -f1)"
/usr/sbin/runuser -u ubuntu -- /usr/bin/python3 - "$digest" <<'PY' || failed=1
import hashlib,os,stat,sys
from pathlib import Path
p=Path('/home/ubuntu/.smm-public-connection/routine-video.json')
d=os.lstat(p.parent)
assert d.st_uid==os.getuid() and stat.S_ISDIR(d.st_mode) and stat.S_IMODE(d.st_mode)==0o700
assert p.parent.resolve()==p.parent
try:s=os.lstat(p)
except FileNotFoundError:sys.exit(0)
assert stat.S_ISREG(s.st_mode) and s.st_uid==os.getuid() and s.st_nlink==1 and stat.S_IMODE(s.st_mode)==0o600 and s.st_size<=4096
assert hashlib.sha256(p.read_bytes()).hexdigest()==sys.argv[1]
again=os.lstat(p)
assert (s.st_dev,s.st_ino,s.st_ctime_ns)==(again.st_dev,again.st_ino,again.st_ctime_ns)
p.unlink()
fd=os.open(p.parent,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW)
try:os.fsync(fd)
finally:os.close(fd)
PY
[[ "$failed" == 0 ]] || { echo VIDEO_RECEIVE_EXPIRY_REVIEW_REQUIRED >&2; exit 1; }
[[ "$(systemctl is-active smm-video-intake.socket || true)" == inactive ]]
[[ "$(systemctl is-enabled smm-video-intake.socket || true)" == disabled ]]
[[ ! -e /run/smm-video-intake.sock && ! -L /run/smm-video-intake.sock ]]
[[ ! -e /etc/smm-video-intake/video-intake-approval.json && ! -L /etc/smm-video-intake/video-intake-approval.json ]]
[[ ! -e /home/ubuntu/.smm-public-connection/routine-video.json && ! -L /home/ubuntu/.smm-public-connection/routine-video.json ]]
rm -f -- "$state/approval.expected" "$state/policy.expected" "$state/expire.sh" "$state/cleanup.lock"
rmdir "$state"
echo VIDEO_RECEIVE_WINDOW_CLOSED
echo VIDEO_MEDIA_AND_JOURNALS_RETAINED
echo NO_PUBLICATION
