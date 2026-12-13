#!/usr/bin/env bash
# Copyright (c) 2026 Eduardo Yauri. All rights reserved.
# Dispatch a received, independently identified original exactly once.
set -Eeuo pipefail
umask 077
export LC_ALL=C SYSTEMD_PAGER=cat
[[ "$(id -un)" == ubuntu && "$(hostname -s)" == kairoseth-devops-01 && "$#" == 2 ]]
sha="$1"; bytes="$2"
[[ "$sha" =~ ^[a-f0-9]{64}$ && "$bytes" =~ ^[1-9][0-9]{1,8}$ ]]
(( bytes >=16 && bytes <=160*1024*1024 ))
repo="$(git rev-parse --show-toplevel)"
rev="$(git -C "$repo" rev-parse HEAD)"
account=smm-video-broker
state=/var/lib/smm-video-broker
base=/opt/smm-video-decoder
provision=/run/lock/smm-video-decoder-provision
lock=/var/lib/smm-video-capacity/locks/broker.lock
socket=smm-video-decoder.socket
svc=smm-public-connection.service
decoder_rev=76b1b8dc7bd5658eddbfdcefd4509ae11a922091
worker_rev=e1743135d515e4435d5ec2bccee676bb1754d23c
sudo -v
[[ "$(systemctl --user is-active "$svc")" == active ]]
gateway_base="$(systemctl --user show "$svc" -p WorkingDirectory --value)"
[[ "$(git -C "$gateway_base" rev-parse HEAD)" == e1743135d515e4435d5ec2bccee676bb1754d23c ]]
pid="$(systemctl --user show "$svc" -p MainPID --value)"
[[ "$pid" =~ ^[1-9][0-9]*$ ]]
[[ "$(cat "$base/revision")" == "$decoder_rev" && "$(cat /opt/smm-video-intake/revision)" == "$worker_rev" ]]
[[ "$(cat /var/lib/smm-video-capacity/revision)" == 7dad29ddd7864c6c4767f3f6da2e4a3c3740ebf2 ]]
[[ "$(systemctl is-active smm-video-status.socket)" == active ]]
[[ "$(systemctl is-active "$(systemd-escape --path --suffix=mount "$state/input")")" == active ]]
for p in "$socket" smm-video-intake.socket; do
  [[ "$(systemctl is-active "$p" || true)" == inactive ]]
  [[ "$(systemctl is-enabled "$p" || true)" == disabled ]]
done
[[ -z "$(sudo systemctl list-units --plain --no-legend --state=active,activating,deactivating 'smm-video-intake@*.service' 'smm-video-decoder@*.service')" ]]
for p in /run/smm-video-intake.sock /run/smm-video-decoder.sock /etc/smm-video-intake/video-intake-approval.json \
  "$HOME/.smm-public-connection/routine-video.json" "$state/video-intake-pending"; do
  sudo test ! -e "$p"; sudo test ! -L "$p"
done
sudo mkdir -m 0700 "$provision"
lab=""
scratch=""
started=0
controller=""
stop_units(){
  if [[ -n "$controller" ]]; then
    local running
    running="$(sudo systemctl list-units --plain --no-legend --state=active,activating,deactivating "$controller")" || return 1
    if [[ -n "$running" ]]; then sudo systemctl stop "$controller" || return 1; fi
    running="$(sudo systemctl list-units --plain --no-legend --state=active,activating,deactivating "$controller")" || return 1
    [[ -z "$running" ]] || return 1
  fi
  sudo systemctl stop "$socket" || return 1
  local remaining instances name
  instances="$(sudo systemctl list-units --plain --no-legend --state=active,activating,deactivating 'smm-video-decoder@*.service')" || return 1
  while read -r name _; do
    [[ -z "$name" ]] && continue
    [[ "$name" == smm-video-decoder@*.service ]] || return 1
    sudo systemctl stop "$name" || return 1
  done <<< "$instances"
  remaining="$(sudo systemctl list-units --plain --no-legend --state=active,activating,deactivating "$socket" 'smm-video-decoder@*.service')" || return 1
  [[ -z "$remaining" ]] && sudo test ! -e /run/smm-video-decoder.sock && sudo test ! -L /run/smm-video-decoder.sock
}
cleanup(){
  local rc=$?
  trap - EXIT
  if [[ "$started" == 1 ]]; then
    stop_units || { echo VIDEO_DISPATCH_CLEANUP_REVIEW_REQUIRED >&2; exit 1; }
  fi
  if [[ -n "$lab" ]]; then
    [[ "$lab" =~ ^/run/smm-vdispatch\.[A-Za-z0-9]{8}$ ]]
    sudo rm -rf -- "$lab"
  fi
  if [[ -n "$scratch" ]]; then rm -rf -- "$scratch"; fi
  sudo rmdir "$provision"
  if [[ "$rc" != 0 ]]; then echo VIDEO_DISPATCH_RESULT_UNCERTAIN_CHECK_STATUS >&2; fi
  echo VIDEO_REAL_MEDIA_RETAINED
  echo NO_PUBLICATION
  exit "$rc"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
uid="$(id -u "$account")"
[[ "$uid" != 0 && "$uid" != 65534 && "$uid" != "$(id -u)" ]]
for p in "$socket" smm-video-decoder@.service; do
  [[ "$(sudo stat -c '%u:%a:%F' "/etc/systemd/system/$p")" == 0:644:regular\ file ]]
  git -C "$repo" show "$decoder_rev:deploy/video/$p" | sudo cmp -s - "/etc/systemd/system/$p"
done
[[ -z "$(systemctl show "$socket" -p DropInPaths --value)" ]]
[[ -z "$(systemctl show smm-video-decoder@dispatch-check.service -p DropInPaths --value)" ]]
for p in src/runtime/video-decoder-stdio.ts src/runtime/video-worker-contract.ts src/runtime/video-validation-candidate.ts src/providers/chatgpt-video-stage.ts src/providers/linkedin-rest-video-contract.ts; do
  git -C "$repo" show "$decoder_rev:$p" | sudo cmp -s - "$base/root/app/$p"
done
[[ "$(sudo find "$state/input" -mindepth 1 -maxdepth 1 -printf '%f\n')" == source.mp4 ]]
[[ "$(sudo stat -c '%u:%a:%h:%s:%F' "$state/input/source.mp4")" == "$uid:444:1:$bytes:regular file" ]]
sudo -u "$account" -- /usr/bin/flock -n -E 75 "$lock" /usr/bin/python3 - "$state" "$sha" "$bytes" <<'PY'
import json,sqlite3,sys,time
from pathlib import Path
p=Path(sys.argv[1])
with sqlite3.connect('file:'+str(p/'video-jobs.sqlite')+'?mode=ro',uri=True) as db:
    assert db.execute('PRAGMA quick_check').fetchall()==[('ok',)]
    rows=db.execute('SELECT state,request_json FROM video_job').fetchall()
    assert len(rows)==1 and rows[0][0]=='queued'
    q=json.loads(rows[0][1])
    assert q['sha256']==sys.argv[2] and q['byteLength']==int(sys.argv[3])
    assert q['expiresAt']>time.time_ns()//1000000
PY
admissions_before="$(sudo sha256sum "$state/video-intake-admissions.sqlite" | cut -d' ' -f1)"
echo VIDEO_DISPATCH_APPROVED_QUEUED_ASSET_OK
scratch="$(mktemp -d)"
lab="$(sudo mktemp -d /run/smm-vdispatch.XXXXXXXX)"
[[ "$lab" =~ ^/run/smm-vdispatch\.[A-Za-z0-9]{8}$ ]]
sudo chmod 0711 "$lab"
sudo install -d -m 0755 "$lab/app"
for p in src/runtime/video-dispatch-once.ts src/runtime/video-fixed-input-controller.ts \
  src/runtime/video-job-journal.ts src/runtime/video-worker-socket.ts src/runtime/video-worker-contract.ts \
  src/runtime/video-installed-storage.ts src/runtime/video-intake-recovery-marker.ts src/runtime/video-private-intake.ts \
  src/providers/chatgpt-video-stage.ts src/providers/linkedin-rest-video-contract.ts; do
  mkdir -p "$scratch/$(dirname "$p")"
  git -C "$repo" show "$rev:$p" > "$scratch/$p"
  sudo install -D -m 0444 "$scratch/$p" "$lab/app/$p"
  sudo cmp -s "$scratch/$p" "$lab/app/$p"
done
printf '%s\n' '{"type":"module"}' > "$scratch/package.json"
sudo install -m 0444 "$scratch/package.json" "$lab/app/package.json"
started=1
sudo systemctl start "$socket"
[[ "$(sudo stat -c '%u:%a:%F' /run/smm-video-decoder.sock)" == "$uid:600:socket" ]]
controller="smm-video-dispatch-$(date +%s)-$$.service"
sudo systemd-run --wait --collect --pipe --service-type=exec --unit="$controller" \
  -p "User=$account" -p "Group=$account" -p "WorkingDirectory=$lab/app" \
  -p NoNewPrivileges=yes -p 'CapabilityBoundingSet=' -p 'AmbientCapabilities=' \
  -p PrivateNetwork=yes -p RestrictAddressFamilies=AF_UNIX -p PrivateDevices=yes -p PrivateTmp=yes \
  -p ProtectSystem=strict -p ProtectHome=yes \
  -p "ReadWritePaths=$state $state/input $lock" -p ReadOnlyPaths=/var/lib/smm-video-capacity \
  -p ProtectKernelTunables=yes -p ProtectKernelModules=yes -p ProtectControlGroups=yes \
  -p RestrictSUIDSGID=yes -p RestrictNamespaces=yes -p LockPersonality=yes -p SystemCallArchitectures=native \
  -p MemoryMax=128M -p MemorySwapMax=0 -p TasksMax=24 -p CPUQuota=100% \
  -p LimitCORE=0 -p RuntimeMaxSec=340s -p TimeoutStopSec=5s -p KillMode=control-group \
  -p Restart=no -p UMask=0077 \
  /usr/bin/flock -n -E 75 "$lock" /usr/bin/node --experimental-strip-types \
  "$lab/app/src/runtime/video-dispatch-once.ts" "$sha" "$bytes"
# The transient controller is collected after success.
controller=""
stop_units
started=0
[[ "$(systemctl is-enabled "$socket" || true)" == disabled ]]
[[ "$(systemctl --user show "$svc" -p MainPID --value)" == "$pid" ]]
[[ "$(sudo sha256sum "$state/video-intake-admissions.sqlite" | cut -d' ' -f1)" == "$admissions_before" ]]
[[ "$(sudo sha256sum "$state/input/source.mp4" | cut -d' ' -f1)" == "$sha" ]]
echo VIDEO_REAL_DISPATCH_COMPLETE
echo VIDEO_REAL_ORIGINAL_DIGEST_UNCHANGED
echo VIDEO_DECODER_SOCKET_DISABLED
echo NO_GATEWAY_CHANGE
