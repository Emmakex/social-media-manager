#!/usr/bin/env bash
# Copyright (c) 2026 Eduardo Yauri. All rights reserved.
# Exact disabled-intake upgrade and read-only status verification. No real media.
set -Eeuo pipefail
umask 077
export LC_ALL=C SYSTEMD_PAGER=cat
[[ "$(id -un)" == ubuntu && "$(hostname -s)" == kairoseth-devops-01 && "$#" == 0 ]]
repo="$(git rev-parse --show-toplevel)"
rev="$(git -C "$repo" rev-parse HEAD)"
old_intake=a91fe563017b1f61c660ca10c3943851e3eec6a8
old_status=9af0f8dfd4382c1c472f3adc9dc2b55a6852be3e
intake=/opt/smm-video-intake
status=/opt/smm-video-decoder/status
state=/var/lib/smm-video-broker
authority=/etc/smm-video-intake
account=smm-video-broker
provision=/run/lock/smm-video-decoder-provision
lock=/var/lib/smm-video-capacity/locks/broker.lock
socket=smm-video-status.socket
svc=smm-public-connection.service
marker="$state/video-intake-pending"
scratch=""
changed=0
complete=0
stage=preflight
sudo -v
sudo mkdir -m 0700 "$provision"
cleanup(){
  local rc=$?
  trap - EXIT
  if [[ "$rc" != 0 ]]; then printf 'VIDEO_RECOVERY_UPGRADE_FAILED_AT=%s RC=%s\n' "$stage" "$rc" >&2; fi
  if [[ "$changed" == 1 && "$complete" != 1 ]]; then
    # Keep the maintenance lock if the synthetic marker or any worker state
    # is uncertain. The intake remains disabled; do not automatically replace
    # status code while an instance may be executing.
    if sudo test -e "$marker" || sudo test -L "$marker"; then
      echo VIDEO_RECOVERY_UPGRADE_REVIEW_REQUIRED >&2
      exit 1
    fi
    if [[ "$(systemctl is-active "$socket" || true)" != active ]]; then
      echo VIDEO_RECOVERY_STATUS_OFFLINE_REVIEW_REQUIRED >&2
    fi
    echo VIDEO_RECOVERY_UPGRADE_REVIEW_REQUIRED >&2
    exit 1
  fi
  if [[ -n "$scratch" ]]; then rm -rf -- "$scratch"; fi
  sudo rmdir "$provision"
  exit "$rc"
}
trap cleanup EXIT
uid="$(id -u "$account")"
[[ "$uid" != 0 && "$uid" != 65534 && "$uid" != "$(id -u)" ]]
[[ "$(sudo cat "$intake/revision")" == "$old_intake" ]]
[[ "$(sudo cat "$status/revision")" == "$old_status" ]]
[[ "$(systemctl --user is-active "$svc")" == active ]]
[[ "$(systemctl is-active "$socket")" == active ]]
[[ "$(systemctl is-enabled "$socket")" == enabled ]]
for p in smm-video-intake.socket smm-video-decoder.socket; do
  [[ "$(systemctl is-active "$p" || true)" == inactive ]]
  [[ "$(systemctl is-enabled "$p" || true)" == disabled ]]
done
[[ -z "$(sudo systemctl list-units --plain --no-legend --state=active,activating,deactivating 'smm-video-intake@*.service' 'smm-video-decoder@*.service')" ]]
[[ "$(sudo cat /var/lib/smm-video-capacity/revision)" == 7dad29ddd7864c6c4767f3f6da2e4a3c3740ebf2 ]]
[[ "$(systemctl is-active "$(systemd-escape --path --suffix=mount "$state/input")")" == active ]]
[[ -z "$(sudo find "$state/input" -mindepth 1 -maxdepth 1 -print -quit)" ]]
[[ -z "$(sudo find "$authority" -mindepth 1 -maxdepth 1 -print -quit)" ]]
sudo test ! -e "$marker"; sudo test ! -L "$marker"
sudo -u "$account" -- /usr/bin/flock -n -E 75 "$lock" /usr/bin/python3 - "$state" <<'PY'
import sqlite3,sys
from pathlib import Path
p=Path(sys.argv[1])
for name,table in [('video-jobs.sqlite','video_job'),('video-intake-admissions.sqlite','intake_admission')]:
    with sqlite3.connect('file:'+str(p/name)+'?mode=ro',uri=True) as db:
        assert db.execute('PRAGMA quick_check').fetchall()==[('ok',)]
        assert db.execute('SELECT count(*) FROM '+table).fetchone()==(0,)
PY
pid="$(systemctl --user show "$svc" -p MainPID --value)"
[[ "$pid" =~ ^[1-9][0-9]*$ ]]
db_before="$(sudo sha256sum "$state/video-jobs.sqlite" "$state/video-intake-admissions.sqlite")"
common=(src/runtime/video-job-journal.ts src/runtime/video-worker-contract.ts src/providers/chatgpt-video-stage.ts src/providers/linkedin-rest-video-contract.ts)
intake_unchanged=(src/runtime/video-intake-stage-probe.ts src/runtime/video-intake-approval.ts src/runtime/video-intake-admissions.ts src/runtime/video-intake-handler.ts src/runtime/video-intake-frame.ts src/runtime/video-private-intake.ts src/runtime/video-installed-storage.ts)
status_update=(src/runtime/video-status-service.ts src/runtime/video-status-transport.ts src/runtime/video-status-contract.ts)
status_new=(src/runtime/video-recovery-status-service.ts src/runtime/video-intake-recovery-marker.ts)
check_file(){
  local base="$1" old="$2" p="$3"
  [[ "$(sudo realpath -e "$base/$p")" == "$base/$p" ]]
  [[ "$(sudo stat -c '%u:%a:%h:%F' "$base/$p")" == '0:444:1:regular file' ]]
  git -C "$repo" show "$old:$p" | sudo cmp -s - "$base/$p"
}
for p in "${common[@]}" "${intake_unchanged[@]}" src/runtime/video-intake-service.ts; do check_file "$intake" "$old_intake" "$p"; done
for p in "${common[@]}" "${status_update[@]}" src/runtime/video-status-provision.ts; do check_file "$status" "$old_status" "$p"; done
for p in "${common[@]}" "${intake_unchanged[@]}"; do git -C "$repo" show "$rev:$p" | sudo cmp -s - "$intake/$p"; done
for p in "${common[@]}"; do git -C "$repo" show "$rev:$p" | sudo cmp -s - "$status/$p"; done
for p in "${status_new[@]}"; do sudo test ! -e "$status/$p"; sudo test ! -L "$status/$p"; done
sudo test ! -e "$intake/src/runtime/video-intake-recovery-marker.ts"
sudo test ! -L "$intake/src/runtime/video-intake-recovery-marker.ts"
for p in smm-video-status.socket smm-video-status@.service; do
  git -C "$repo" show "$old_status:deploy/video/$p" | sudo cmp -s - "/etc/systemd/system/$p"
done
for p in smm-video-intake.socket smm-video-intake@.service; do
  git -C "$repo" show "$old_intake:deploy/video/$p" | sudo cmp -s - "/etc/systemd/system/$p"
done
[[ -z "$(systemctl show smm-video-status@upgrade-check.service -p DropInPaths --value)" ]]
[[ -z "$(systemctl show "$socket" -p DropInPaths --value)" ]]
echo VIDEO_RECOVERY_UPGRADE_BASELINE_OK
stage=stop-status
changed=1
sudo systemctl stop "$socket"
instances="$(sudo systemctl list-units --plain --no-legend --state=active,activating,deactivating 'smm-video-status@*.service')"
while read -r name _; do
  [[ -z "$name" ]] && continue
  [[ "$name" == smm-video-status@*.service ]]
  sudo systemctl stop "$name"
done <<< "$instances"
[[ -z "$(sudo systemctl list-units --plain --no-legend --state=active,activating,deactivating "$socket" 'smm-video-status@*.service')" ]]
sudo test ! -e /run/smm-video-status.sock
stage=install
scratch="$(mktemp -d)"
install_exact(){
  local base="$1" p="$2"
  git -C "$repo" show "$rev:$p" > "$scratch/source"
  sudo test ! -e "$base/$p.upgrade-new"; sudo test ! -L "$base/$p.upgrade-new"
  sudo install -m 0444 "$scratch/source" "$base/$p.upgrade-new"
  sudo mv -T -- "$base/$p.upgrade-new" "$base/$p"
  sudo cmp -s "$scratch/source" "$base/$p"
}
for p in "${status_new[@]}" "${status_update[@]}"; do install_exact "$status" "$p"; done
install_exact "$intake" src/runtime/video-intake-recovery-marker.ts
install_exact "$intake" src/runtime/video-intake-service.ts
stage=verify-status
sudo systemctl start "$socket"
[[ "$(systemctl is-active "$socket")" == active ]]
[[ "$(systemctl is-enabled "$socket")" == enabled ]]
/usr/bin/node --experimental-strip-types "$status/src/runtime/video-status-provision.ts" verify
# Test only a synthetic empty metadata marker; never create media. Hold the
# actual shared flock across creation, query and exact-inode removal.
sudo /usr/bin/flock -n -E 75 "$lock" /usr/bin/python3 - "$state" "$uid" "$(id -g "$account")" <<'PY'
import json,os,socket,stat,subprocess,sys
from pathlib import Path
root=Path(sys.argv[1]);uid=int(sys.argv[2]);gid=int(sys.argv[3])
path=root/'video-intake-pending'
def syncdir():
    fd=os.open(root,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW)
    try:os.fsync(fd)
    finally:os.close(fd)
fd=os.open(path,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600)
try:
    os.fchown(fd,uid,gid);os.fchmod(fd,0o600);os.fsync(fd)
    initial=os.fstat(fd)
finally:os.close(fd)
syncdir()
try:
    code='''import json,socket,secrets
q=dict(version=1,operation="status",nonce=secrets.token_hex(32))
with socket.socket(socket.AF_UNIX) as s:
 s.settimeout(4);s.connect("/run/smm-video-status.sock")
 s.sendall(json.dumps(q,separators=(",",":")).encode());s.shutdown(socket.SHUT_WR)
 raw=b""
 while True:
  b=s.recv(4096)
  if not b:break
  raw+=b
  assert len(raw)<=4096
 assert json.loads(raw)==dict(version=1,nonce=q["nonce"],state="recovery-required",ingestionEnabled=False,publicationEnabled=False)
'''
    subprocess.run(['/usr/sbin/runuser','-u','ubuntu','--','/usr/bin/python3','-c',code],check=True,timeout=10)
    print('VIDEO_RECOVERY_STATUS_MARKER_OK')
finally:
    s=os.lstat(path)
    assert (s.st_dev,s.st_ino,s.st_ctime_ns,s.st_uid,s.st_gid,s.st_mode,s.st_nlink,s.st_size)==(initial.st_dev,initial.st_ino,initial.st_ctime_ns,uid,gid,stat.S_IFREG|0o600,1,0)
    assert not list((root/'input').iterdir())
    os.unlink(path);syncdir()
PY
/usr/bin/node --experimental-strip-types "$status/src/runtime/video-status-provision.ts" verify
stage=verify-production
[[ "$(sudo sha256sum "$state/video-jobs.sqlite" "$state/video-intake-admissions.sqlite")" == "$db_before" ]]
[[ "$(systemctl --user show "$svc" -p MainPID --value)" == "$pid" ]]
[[ -z "$(sudo find "$state/input" -mindepth 1 -maxdepth 1 -print -quit)" ]]
[[ -z "$(sudo find "$authority" -mindepth 1 -maxdepth 1 -print -quit)" ]]
sudo test ! -e "$marker"; sudo test ! -L "$marker"
for p in smm-video-intake.socket smm-video-decoder.socket; do
  [[ "$(systemctl is-active "$p" || true)" == inactive ]]
  [[ "$(systemctl is-enabled "$p" || true)" == disabled ]]
done
for base in "$status" "$intake"; do
  printf '%s\n' "$rev" | sudo tee "$base/revision" >/dev/null
  sudo chmod 0444 "$base/revision"
done
complete=1
echo VIDEO_RECOVERY_UPGRADE_COMPLETE
echo VIDEO_INTAKE_SOCKET_DISABLED
echo VIDEO_PRODUCTION_JOURNALS_UNCHANGED
echo NO_GATEWAY_CHANGE
echo NO_REAL_VIDEO_TRANSFER
echo NO_PUBLICATION
