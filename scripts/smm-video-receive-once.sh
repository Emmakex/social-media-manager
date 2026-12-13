#!/usr/bin/env bash
# Copyright (c) 2026 Eduardo Yauri. All rights reserved.
# Exact independent operator-approved identity; temporary receive-only window.
set -Eeuo pipefail
umask 077
export LC_ALL=C SYSTEMD_PAGER=cat
[[ "$(id -un)" == ubuntu && "$(hostname -s)" == kairoseth-devops-01 && "$#" == 3 ]]
digest="$1"; bytes="$2"; host="$3"
[[ "$digest" =~ ^[a-f0-9]{64}$ && "$bytes" =~ ^[1-9][0-9]{1,8}$ ]]
(( bytes >= 16 && bytes <= 160*1024*1024 ))
[[ "$host" == oaisdmntprnortheu.blob.core.windows.net || "$host" == oaisdmntprukwest.blob.core.windows.net ]]
repo="$(git rev-parse --show-toplevel)"
rev="$(git -C "$repo" rev-parse HEAD)"
gateway=e1743135d515e4435d5ec2bccee676bb1754d23c
worker=e1743135d515e4435d5ec2bccee676bb1754d23c
status_rev=549c1793d2ab106044066c6beceb9449c478c1d0
svc=smm-public-connection.service
account=smm-video-broker
state=/var/lib/smm-video-broker
policy="$HOME/.smm-public-connection/routine-video.json"
authority=/etc/smm-video-intake
approval="$authority/video-intake-approval.json"
provision=/run/lock/smm-video-decoder-provision
lock=/var/lib/smm-video-capacity/locks/broker.lock
sudo -v
[[ "$HOME" == /home/ubuntu ]]
[[ "$(systemctl --user is-active "$svc")" == active ]]
base="$(systemctl --user show "$svc" -p WorkingDirectory --value)"
[[ "$(git -C "$base" rev-parse HEAD)" == "$gateway" ]]
systemctl --user show "$svc" -p ExecStart --value | grep -q -- '--multimedia-video-intake'
pid="$(systemctl --user show "$svc" -p MainPID --value)"
[[ "$pid" =~ ^[1-9][0-9]*$ ]]
[[ -z "$(systemctl --user list-units --plain --no-legend --state=active,activating 'smm-video-intake-rollback-*.timer' 'smm-video-diagnostics-rollback-*.timer')" ]]
[[ "$(cat /opt/smm-video-intake/revision)" == "$worker" && "$(cat /opt/smm-video-decoder/status/revision)" == "$status_rev" ]]
[[ "$(cat /var/lib/smm-video-capacity/revision)" == 7dad29ddd7864c6c4767f3f6da2e4a3c3740ebf2 ]]
[[ "$(systemctl is-active smm-video-status.socket)" == active ]]
[[ "$(systemctl is-active "$(systemd-escape --path --suffix=mount "$state/input")")" == active ]]
for p in smm-video-intake.socket smm-video-decoder.socket; do
  [[ "$(systemctl is-active "$p" || true)" == inactive ]]
  [[ "$(systemctl is-enabled "$p" || true)" == disabled ]]
done
[[ -z "$(sudo systemctl list-units --plain --no-legend --state=active,activating,deactivating 'smm-video-intake@*.service' 'smm-video-decoder@*.service')" ]]
[[ -z "$(sudo systemctl list-units --plain --no-legend --state=active,activating 'smm-video-receive-expire-*.timer' 'smm-video-receive-expire-*.service')" ]]
[[ "$(realpath -e "$(dirname "$policy")")" == "$(dirname "$policy")" ]]
[[ "$(stat -c '%u:%a:%F' "$(dirname "$policy")")" == "$(id -u):700:directory" ]]
[[ "$(sudo realpath -e "$authority")" == "$authority" ]]
[[ "$(sudo stat -c '%u:%a:%F' "$authority")" == 0:755:directory ]]
for p in "$policy" "$approval" /run/smm-video-intake.sock "$state/video-intake-pending"; do
  sudo test ! -e "$p"; sudo test ! -L "$p"
done
for p in smm-video-intake.socket smm-video-intake@.service; do
  git -C "$repo" show "$worker:deploy/video/$p" | sudo cmp -s - "/etc/systemd/system/$p"
done
[[ -z "$(systemctl show smm-video-intake.socket -p DropInPaths --value)" ]]
[[ -z "$(systemctl show smm-video-intake@receive-check.service -p DropInPaths --value)" ]]
sudo mkdir -m 0700 "$provision"
scratch="$(mktemp -d)"
ready=0
helper=0
timer=""
cleanup(){
  local rc=$?
  trap - EXIT
  rm -rf -- "$scratch"
  if [[ "$ready" != 1 ]]; then
    if [[ "$helper" == 1 ]]; then
      if [[ -n "$timer" ]]; then sudo systemctl stop "$timer.timer" || true; fi
      sudo /usr/bin/bash "$provision/expire.sh" || echo VIDEO_RECEIVE_MANUAL_REVIEW_REQUIRED >&2
    else
      # Before installing helper and creating any policy/approval.
      sudo rmdir "$provision" || echo VIDEO_RECEIVE_MANUAL_REVIEW_REQUIRED >&2
    fi
  fi
  exit "$rc"
}
trap cleanup EXIT
[[ -z "$(sudo find "$state/input" -mindepth 1 -maxdepth 1 -print -quit)" ]]
[[ -z "$(sudo find "$authority" -mindepth 1 -maxdepth 1 -print -quit)" ]]
sudo -u "$account" -- /usr/bin/flock -n -E 75 "$lock" /usr/bin/node --experimental-strip-types --input-type=module - <<'JS'
import {inspectLockedVideoStorageCandidate} from '/opt/smm-video-intake/src/runtime/video-installed-storage.ts';
await inspectLockedVideoStorageCandidate();
console.log('VIDEO_RECEIVE_STORAGE_GUARD_OK');
JS
sudo -u "$account" -- /usr/bin/flock -n -E 75 "$lock" /usr/bin/python3 - "$state" <<'PY'
import sqlite3,sys
from pathlib import Path
p=Path(sys.argv[1])
for name,table in [('video-jobs.sqlite','video_job'),('video-intake-admissions.sqlite','intake_admission')]:
    with sqlite3.connect('file:'+str(p/name)+'?mode=ro',uri=True) as db:
        assert db.execute('PRAGMA quick_check').fetchall()==[('ok',)]
        count=db.execute('SELECT count(*) FROM '+table).fetchone()[0]
        if table=='video_job':assert count==0
        else:assert 0<=count<4096
PY
db_before="$(sudo sha256sum "$state/video-jobs.sqlite" "$state/video-intake-admissions.sqlite")"
git -C "$repo" show "$rev:scripts/smm-video-receive-expire.sh" > "$scratch/expire.sh"
bash -n "$scratch/expire.sh"
# Policy and exact approval bytes are prepared before opening the window.
/usr/bin/python3 - "$scratch" "$digest" "$bytes" "$host" <<'PY'
import json,secrets,sys
from pathlib import Path
root=Path(sys.argv[1])
p=dict(mode='owner-confirmed-video-v1',epoch=secrets.token_hex(32),host=sys.argv[4],ingestionEnabled=True)
(root/'policy.expected').write_text(json.dumps(p,separators=(',',':')),encoding='utf-8')
PY
sudo install -m 0400 "$scratch/policy.expected" "$provision/policy.expected"
sudo install -m 0500 "$scratch/expire.sh" "$provision/expire.sh"
# No authority can exist before approval.expected is written. The helper is
# installed before any socket or policy change.
helper=1
echo "VIDEO_RECEIVE_APPROVED_BYTES=$bytes"
echo "VIDEO_RECEIVE_APPROVED_SHA256=$digest"
echo "VIDEO_RECEIVE_APPROVED_HOST=$host"
printf '%s\n' 'Type APPROVE ONE VIDEO RECEIVE to authorize only receipt of this exact MP4; no decoding or publication.'
read -r answer </dev/tty
[[ "$answer" == 'APPROVE ONE VIDEO RECEIVE' ]]
# Time-limited root approval starts only after the explicit operator action.
/usr/bin/python3 - "$scratch" "$digest" "$bytes" <<'PY'
import json,secrets,sys,time
from pathlib import Path
now=time.time_ns()//1000000
a=dict(version=1,purpose='receive-only',approvalId=secrets.token_hex(32),sha256=sys.argv[2],byteLength=int(sys.argv[3]),issuedAt=now,expiresAt=now+120000)
(Path(sys.argv[1])/'approval.expected').write_text(json.dumps(a,separators=(',',':')),encoding='utf-8')
PY
sudo install -m 0400 "$scratch/approval.expected" "$provision/approval.expected"
timer="smm-video-receive-expire-$(date +%s)-$$"
sudo systemd-run --quiet --on-active=125s --timer-property=AccuracySec=1s --unit="$timer" /usr/bin/bash "$provision/expire.sh"
sudo systemctl is-active --quiet "$timer.timer"
sudo systemctl start smm-video-intake.socket
[[ "$(systemctl is-active smm-video-intake.socket)" == active ]]
[[ "$(systemctl is-enabled smm-video-intake.socket || true)" == disabled ]]
[[ "$(stat -c '%u:%a:%F' /run/smm-video-intake.sock)" == "$(id -u):600:socket" ]]
[[ "$(sudo sha256sum "$state/video-jobs.sqlite" "$state/video-intake-admissions.sqlite")" == "$db_before" ]]
[[ "$(systemctl --user show "$svc" -p MainPID --value)" == "$pid" ]]
# Exclusive no-follow writes; never replace an existing authorization.
create_exact(){
  local source="$1" target="$2" mode="$3"
  shift 3
  "$@" /usr/bin/python3 - "$source" "$target" "$mode" <<'PY'
import os,sys,stat
from pathlib import Path
src,p=Path(sys.argv[1]),Path(sys.argv[2])
mode=int(sys.argv[3],8)
d=os.lstat(p.parent)
assert stat.S_ISDIR(d.st_mode) and d.st_uid==os.getuid() and p.parent.resolve()==p.parent
data=src.read_bytes()
assert 0<len(data)<=4096
fd=os.open(p,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600)
try:
    with os.fdopen(fd,'wb',closefd=False) as out:out.write(data);out.flush()
    os.fchmod(fd,mode);os.fsync(fd)
finally:os.close(fd)
fd=os.open(p.parent,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW)
try:os.fsync(fd)
finally:os.close(fd)
PY
}
create_exact "$scratch/policy.expected" "$policy" 0600
create_exact "$provision/approval.expected" "$approval" 0444 sudo
[[ "$(stat -c '%u:%a:%h:%F' "$policy")" == "$(id -u):600:1:regular file" ]]
[[ "$(sudo stat -c '%u:%a:%h:%F' "$approval")" == 0:444:1:regular\ file ]]
sudo cmp -s "$provision/approval.expected" "$approval"
cmp -s "$scratch/policy.expected" "$policy"
ready=1
echo VIDEO_RECEIVE_WINDOW_ARMED
echo "EXPIRY_TIMER=$timer.timer"
echo VIDEO_RECEIVE_APPROVAL_MAX_120_SECONDS
echo NO_DECODER_ACTIVATION
echo NO_PUBLICATION
