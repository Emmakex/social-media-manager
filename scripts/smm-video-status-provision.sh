#!/usr/bin/env bash
# Copyright (c) 2026 Eduardo Yauri. All rights reserved.
# Fresh read-only status provision; decoder and gateway unchanged.
set -Eeuo pipefail
umask 077
export LC_ALL=C SYSTEMD_PAGER=cat
[[ "$(id -un)" == ubuntu && "$#" == 1 && "$1" == activate-status-only ]]
repo="$(git rev-parse --show-toplevel)"
rev="$(git -C "$repo" rev-parse HEAD)"
account=smm-video-broker
base=/opt/smm-video-decoder/status
state=/var/lib/smm-video-broker
unit=smm-video-status
socket=/run/smm-video-status.sock
lock=/run/lock/smm-video-decoder-provision
sudo -v
sudo mkdir -m 0700 "$lock"
scratch=""
made_base=0
made_socket=0
made_service=0
started=0
enabled=0
success=0
journal_digest=""
stop_units(){
  sudo systemctl stop "$unit.socket" || return 1
  local instances name remaining
  instances="$(sudo systemctl list-units --plain --no-legend --state=active,activating,deactivating "$unit@*.service")" || return 1
  while read -r name _; do
    [[ -z "$name" ]] && continue
    [[ "$name" == "$unit"@*.service ]] || return 1
    sudo systemctl stop "$name" || return 1
  done <<< "$instances"
  remaining="$(sudo systemctl list-units --plain --no-legend --state=active,activating,deactivating "$unit.socket" "$unit@*.service")" || return 1
  [[ -z "$remaining" ]] && sudo test ! -e "$socket" && sudo test ! -L "$socket"
}
cleanup(){
  local rc=$?
  trap - EXIT
  if [[ "$success" != 1 ]]; then
    if [[ "$enabled" == 1 ]]; then
      sudo systemctl disable "$unit.socket" || { echo VIDEO_STATUS_ROLLBACK_BLOCKED >&2; exit 1; }
    fi
    if [[ "$started" == 1 ]]; then
      stop_units || { echo VIDEO_STATUS_ROLLBACK_BLOCKED >&2; exit 1; }
    fi
    if [[ "$made_socket" == 1 ]]; then sudo rm -- "/etc/systemd/system/$unit.socket"; fi
    if [[ "$made_service" == 1 ]]; then sudo rm -- "/etc/systemd/system/$unit@.service"; fi
    if [[ "$made_socket" == 1 || "$made_service" == 1 ]]; then sudo systemctl daemon-reload; fi
    # Keep any created database on failure for inspection. Never discard work.
    if [[ "$made_base" == 1 ]]; then sudo rm -rf -- "$base"; fi
    echo VIDEO_STATUS_PROVISION_ROLLED_BACK
    if sudo test -e "$state/video-jobs.sqlite"; then echo VIDEO_STATUS_JOURNAL_RETAINED; fi
  fi
  if [[ -n "$scratch" ]]; then rm -rf -- "$scratch"; fi
  sudo rmdir "$lock"
  exit "$rc"
}
trap cleanup EXIT
[[ "$(systemctl --user is-active smm-public-connection.service)" == active ]]
pid="$(systemctl --user show smm-public-connection.service -p MainPID --value)"
[[ "$pid" =~ ^[1-9][0-9]*$ && "$(stat -c %u "/proc/$pid")" == "$(id -u)" ]]
[[ "$(sudo cat /opt/smm-video-decoder/revision)" == 76b1b8dc7bd5658eddbfdcefd4509ae11a922091 ]]
[[ "$(systemctl is-enabled smm-video-decoder.socket || true)" == disabled ]]
[[ "$(systemctl is-active smm-video-decoder.socket || true)" == inactive ]]
uid="$(id -u "$account")"
[[ "$uid" != 0 && "$uid" != 65534 && "$uid" != "$(id -u)" ]]
[[ "$(id -Gn "$account")" == "$account" ]]
[[ "$(getent passwd "$account" | cut -d: -f6-7)" == /nonexistent:/usr/sbin/nologin ]]
[[ "$(sudo passwd -S "$account" | awk '{print $2}')" == L ]]
[[ "$(sudo stat -c '%u:%a:%F' "$state")" == "$uid:700:directory" ]]
[[ "$(sudo stat -c '%u:%a:%F' "$state/input")" == "$uid:700:directory" ]]
[[ "$(sudo find "$state" -mindepth 1 -maxdepth 1 -printf '%f\n')" == input ]]
[[ -z "$(sudo find "$state/input" -mindepth 1 -maxdepth 1 -print -quit)" ]]
if sudo pgrep -u "$uid" >/dev/null; then echo VIDEO_STATUS_ACCOUNT_BUSY >&2; exit 1; else [[ "$?" == 1 ]]; fi
for p in "$base" "$socket" "/etc/systemd/system/sockets.target.wants/$unit.socket"; do
  sudo test ! -e "$p"; sudo test ! -L "$p"
done
for dir in /usr/lib/systemd/system /lib/systemd/system /usr/local/lib/systemd/system /etc/systemd/system /run/systemd/system; do
  for p in "$unit.socket" "$unit@.service" "$unit.socket.d" "$unit@.service.d"; do
    sudo test ! -e "$dir/$p"; sudo test ! -L "$dir/$p"
  done
done
[[ "$(systemctl show "$unit.socket" -p LoadState --value || true)" == not-found ]]
echo VIDEO_STATUS_FRESH_PREFLIGHT_OK
scratch="$(mktemp -d)"
sudo mkdir -m 0755 "$base"
made_base=1
for p in src/runtime/video-status-provision.ts src/runtime/video-status-service.ts \
  src/runtime/video-status-transport.ts src/runtime/video-status-contract.ts \
  src/runtime/video-job-journal.ts src/runtime/video-worker-contract.ts \
  src/providers/chatgpt-video-stage.ts src/providers/linkedin-rest-video-contract.ts; do
  mkdir -p "$scratch/$(dirname "$p")"
  git -C "$repo" show "$rev:$p" > "$scratch/$p"
  sudo install -D -m 0444 "$scratch/$p" "$base/$p"
  sudo cmp -s "$scratch/$p" "$base/$p"
done
printf '%s\n' '{"type":"module"}' > "$scratch/package.json"
sudo install -m 0444 "$scratch/package.json" "$base/package.json"
entry="$base/src/runtime/video-status-provision.ts"
sudo -u "$account" -- /usr/bin/node --experimental-strip-types "$entry" init
[[ "$(sudo stat -c '%u:%a:%F' "$state/video-jobs.sqlite")" == "$uid:600:regular file" ]]
journal_digest="$(sudo sha256sum "$state/video-jobs.sqlite" | cut -d' ' -f1)"
for p in "$unit.socket" "$unit@.service"; do
  git -C "$repo" show "$rev:deploy/video/$p" > "$scratch/$p"
done
sudo install -m 0644 "$scratch/$unit.socket" "/etc/systemd/system/$unit.socket"
made_socket=1
sudo install -m 0644 "$scratch/$unit@.service" "/etc/systemd/system/$unit@.service"
made_service=1
sudo systemd-analyze verify "/etc/systemd/system/$unit.socket" "/etc/systemd/system/$unit@.service"
sudo systemctl daemon-reload
started=1
sudo systemctl start "$unit.socket"
[[ "$(sudo stat -c '%u:%a' "$socket")" == "$(id -u):600" ]]
sudo -u "$account" -- /usr/bin/node --input-type=module - <<'JS'
import {createConnection} from 'node:net';
const s=createConnection('/run/smm-video-status.sock');
const t=setTimeout(()=>{s.destroy();process.exitCode=1;},3000);
s.once('connect',()=>{clearTimeout(t);s.destroy();process.exitCode=1;});
s.once('error',e=>{clearTimeout(t);if(e.code!=='EACCES')process.exitCode=1;else console.log('VIDEO_STATUS_PERMANENT_OTHER_UID_DENIED');});
JS
/usr/bin/node --experimental-strip-types "$entry" verify
[[ "$(sudo sha256sum "$state/video-jobs.sqlite" | cut -d' ' -f1)" == "$journal_digest" ]]
[[ -z "$(sudo find "$state/input" -mindepth 1 -maxdepth 1 -print -quit)" ]]
[[ "$(systemctl --user show smm-public-connection.service -p MainPID --value)" == "$pid" ]]
[[ "$(systemctl is-active smm-video-decoder.socket || true)" == inactive ]]
printf '%s\n' "$rev" | sudo tee "$base/revision" >/dev/null
sudo chmod 0444 "$base/revision"
enabled=1
sudo systemctl enable "$unit.socket"
[[ "$(systemctl is-enabled "$unit.socket")" == enabled ]]
[[ "$(systemctl is-active "$unit.socket")" == active ]]
success=1
echo "VIDEO_STATUS_PERMANENT_REVISION=$rev"
echo VIDEO_STATUS_SOCKET_ACTIVE_ENABLED
echo VIDEO_STATUS_EMPTY_JOURNAL_UNCHANGED
echo VIDEO_DECODER_SOCKET_DISABLED
echo NO_GATEWAY_CHANGE
echo NO_REAL_VIDEO_TRANSFER
echo NO_PUBLICATION
