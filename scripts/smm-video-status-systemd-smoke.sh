#!/usr/bin/env bash
# Copyright (c) 2026 Eduardo Yauri. All rights reserved.
# Temporary synthetic-only status boundary rehearsal.
set -Eeuo pipefail
umask 077
export LC_ALL=C SYSTEMD_PAGER=cat
[[ "$(id -un)" == ubuntu && "$#" == 0 ]]
repo="$(git rev-parse --show-toplevel)"
rev="$(git -C "$repo" rev-parse HEAD)"
account=smm-video-broker
socket=/run/smm-video-status.sock
lock=/run/lock/smm-video-decoder-provision
sudo -v
sudo mkdir -m 0700 "$lock"
lab=""
scratch=""
unit=""
installed_socket=0
installed_service=0
started=0
cleanup(){
  local rc=$?
  trap - EXIT
  if [[ "$started" == 1 ]]; then
    if ! stop_units; then
      echo VIDEO_STATUS_CLEANUP_BLOCKED >&2
      exit 1
    fi
  fi
  if [[ "$installed_socket" == 1 ]]; then sudo rm -- "/run/systemd/system/$unit.socket"; fi
  if [[ "$installed_service" == 1 ]]; then sudo rm -- "/run/systemd/system/$unit@.service"; fi
  if [[ "$installed_socket" == 1 || "$installed_service" == 1 ]]; then sudo systemctl daemon-reload; fi
  if [[ -n "$lab" ]]; then
    [[ "$lab" =~ ^/run/smm-vstatus-lab\.[A-Za-z0-9]{8}$ ]]
    sudo rm -rf -- "$lab"
  fi
  if [[ -n "$scratch" ]]; then rm -rf -- "$scratch"; fi
  sudo rmdir "$lock"
  echo VIDEO_STATUS_REHEARSAL_CLEANED
  exit "$rc"
}
stop_units(){
  sudo systemctl stop "$unit.socket" || return 1
  local remaining instances name
  instances="$(sudo systemctl list-units --plain --no-legend --state=active,activating,deactivating "$unit@*.service")" || return 1
  while read -r name _; do
    [[ -z "$name" ]] && continue
    [[ "$name" == "$unit"@*.service ]] || return 1
    sudo systemctl stop "$name" || return 1
  done <<< "$instances"
  remaining="$(sudo systemctl list-units --plain --no-legend --state=active,activating,deactivating "$unit.socket" "$unit@*.service")" || return 1
  [[ -z "$remaining" ]] && sudo test ! -e "$socket" && sudo test ! -L "$socket"
}
trap cleanup EXIT
[[ "$(systemctl --user is-active smm-public-connection.service)" == active ]]
pid="$(systemctl --user show smm-public-connection.service -p MainPID --value)"
[[ "$pid" =~ ^[1-9][0-9]*$ ]]
[[ "$(stat -c %u "/proc/$pid")" == "$(id -u)" ]]
echo VIDEO_STATUS_GATEWAY_UID_VERIFIED
uid="$(id -u "$account")"
[[ "$uid" != 0 && "$uid" != 65534 && "$uid" != "$(id -u)" ]]
[[ "$(id -Gn "$account")" == "$account" ]]
[[ "$(sudo cat /opt/smm-video-decoder/revision)" == 76b1b8dc7bd5658eddbfdcefd4509ae11a922091 ]]
[[ "$(systemctl is-enabled smm-video-decoder.socket || true)" == disabled ]]
[[ "$(systemctl is-active smm-video-decoder.socket || true)" == inactive ]]
sudo test ! -e "$socket"
sudo test ! -L "$socket"
for dir in /usr/lib/systemd/system /lib/systemd/system /usr/local/lib/systemd/system /etc/systemd/system /run/systemd/system; do
  for p in smm-video-status.socket smm-video-status@.service smm-video-status.socket.d smm-video-status@.service.d; do
    sudo test ! -e "$dir/$p"; sudo test ! -L "$dir/$p"
  done
done
scratch="$(mktemp -d)"
lab="$(sudo mktemp -d /run/smm-vstatus-lab.XXXXXXXX)"
[[ "$lab" =~ ^/run/smm-vstatus-lab\.[A-Za-z0-9]{8}$ ]]
unit="smm-vstatus-lab-$(basename "$lab" | cut -d. -f2)"
sudo chmod 0711 "$lab"
sudo install -d -m 0755 "$lab/app"
sudo install -d -m 0700 -o "$account" -g "$account" "$lab/state" "$lab/state/input"
printf 'synthetic input access sentinel\n' > "$scratch/source.mp4"
sudo install -m 0444 "$scratch/source.mp4" "$lab/state/input/source.mp4"
for p in src/runtime/video-status-systemd-smoke.ts src/runtime/video-status-service.ts \
  src/runtime/video-status-transport.ts src/runtime/video-status-contract.ts \
  src/runtime/video-job-journal.ts src/runtime/video-worker-contract.ts \
  src/providers/chatgpt-video-stage.ts src/providers/linkedin-rest-video-contract.ts; do
  mkdir -p "$scratch/$(dirname "$p")"
  git -C "$repo" show "$rev:$p" > "$scratch/$p"
  sudo install -D -m 0444 "$scratch/$p" "$lab/app/$p"
  sudo cmp -s "$scratch/$p" "$lab/app/$p"
done
printf '%s\n' '{"type":"module"}' > "$scratch/package.json"
sudo install -m 0444 "$scratch/package.json" "$lab/app/package.json"
entry="$lab/app/src/runtime/video-status-systemd-smoke.ts"
sudo -u "$account" -- /usr/bin/node --experimental-strip-types "$entry" init "$lab/state"
digest="$(sudo sha256sum "$lab/state/video-jobs.sqlite" | cut -d' ' -f1)"
git -C "$repo" show "$rev:deploy/video/smm-video-status.socket" > "$scratch/socket"
git -C "$repo" show "$rev:deploy/video/smm-video-status@.service" |
  sed -e "s|^WorkingDirectory=.*|WorkingDirectory=$lab/app|" \
      -e "s|^ExecStart=.*|ExecStart=/usr/bin/node --experimental-strip-types $entry serve $lab/state|" \
      -e "s|^ReadOnlyPaths=.*|ReadOnlyPaths=$lab/state|" \
      -e "s|^InaccessiblePaths=.*|InaccessiblePaths=$lab/state/input|" > "$scratch/service"
for p in "$unit.socket" "$unit@.service"; do
  sudo test ! -e "/run/systemd/system/$p"
  sudo test ! -L "/run/systemd/system/$p"
done
sudo install -m 0644 "$scratch/socket" "/run/systemd/system/$unit.socket"
installed_socket=1
sudo install -m 0644 "$scratch/service" "/run/systemd/system/$unit@.service"
installed_service=1
sudo systemd-analyze verify "/run/systemd/system/$unit.socket" "/run/systemd/system/$unit@.service"
sudo systemctl daemon-reload
started=1
sudo systemctl start "$unit.socket"
[[ "$(sudo stat -c '%u:%a' "$socket")" == "$(id -u):600" ]]
# The broker UID must not be able to open the gateway-owned listener.
sudo -u "$account" -- /usr/bin/node --input-type=module - <<'JS'
import {createConnection} from 'node:net';
const s=createConnection('/run/smm-video-status.sock');
const t=setTimeout(()=>{s.destroy();process.exitCode=1;},3000);
s.once('connect',()=>{clearTimeout(t);s.destroy();process.exitCode=1;});
s.once('error',e=>{clearTimeout(t);if(e.code!=='EACCES')process.exitCode=1;else console.log('VIDEO_STATUS_OTHER_UID_DENIED');});
JS
/usr/bin/node --experimental-strip-types "$entry" client
# Successful response requires the service's OS-level negative access checks.
echo VIDEO_STATUS_OS_WRITE_AND_INPUT_DENIED
# Reject a write-like operation over the very same listener.
 /usr/bin/node --input-type=module - <<'JS'
import {createConnection} from 'node:net';
const s=createConnection({path:'/run/smm-video-status.sock',allowHalfOpen:true});
let bytes=0,connected=false,done=false;
const t=setTimeout(()=>{done=true;s.destroy();process.exitCode=1;},5000);
function finish(ok){if(done)return;done=true;clearTimeout(t);s.destroy();if(!ok||!connected||bytes!==0)process.exitCode=1;else console.log('VIDEO_STATUS_MUTATION_DENIED');}
s.on('connect',()=>{connected=true;});
s.on('data',b=>{bytes+=b.length;});
s.on('error',e=>finish(e.code==='ECONNRESET'));
s.on('end',()=>finish(true));
s.on('close',()=>finish(false));
s.end(JSON.stringify({version:1,operation:'submit',nonce:'a'.repeat(64)}));
JS
stop_units
started=0
[[ "$(sudo sha256sum "$lab/state/video-jobs.sqlite" | cut -d' ' -f1)" == "$digest" ]]
sudo cmp -s "$scratch/source.mp4" "$lab/state/input/source.mp4"
echo VIDEO_STATUS_SYNTHETIC_JOURNAL_UNCHANGED
[[ "$(systemctl --user show smm-public-connection.service -p MainPID --value)" == "$pid" ]]
[[ "$(systemctl is-active smm-video-decoder.socket || true)" == inactive ]]
echo NO_GATEWAY_CHANGE
echo NO_REAL_VIDEO_TRANSFER
echo NO_PUBLICATION
