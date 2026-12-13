#!/usr/bin/env bash
# Copyright (c) 2026 Eduardo Yauri. All rights reserved.
# Rehearse staged preview transport across UIDs in disposable systemd namespace.
set -Eeuo pipefail
umask 077
export LC_ALL=C SYSTEMD_PAGER=cat
[[ "$(id -un)" == ubuntu && "$(hostname -s)" == kairoseth-devops-01 && "$#" == 1 ]]
rev="$1"
[[ "$rev" =~ ^[a-f0-9]{40}$ ]]
repo="$(git rev-parse --show-toplevel)"
[[ "$(git -C "$repo" rev-parse HEAD)" == "$rev" ]]
staged=b58e7ffc6db8056ff2af83e54d7a2a9d1e010dcd
base=/opt/smm-video-preview
account=smm-video-broker
prod=smm-video-preview
svc=smm-public-connection.service
provision=/run/lock/smm-video-decoder-provision
lab=""
unit=""
units=0
locked=0
sudo -v
cleanup(){
  local rc=$?
  trap - EXIT
  if [[ "$units" == 1 ]]; then
    sudo systemctl stop "$unit.socket" || { echo VIDEO_PREVIEW_LAB_RECOVERY_REQUIRED >&2; exit 1; }
    local instances name remaining
    instances="$(sudo systemctl list-units --plain --no-legend --state=active,activating,deactivating "$unit@*.service")" || exit 1
    while read -r name _; do
      [[ -z "$name" ]] && continue
      [[ "$name" == "$unit@"*.service ]] || exit 1
      sudo systemctl stop "$name" || exit 1
    done <<< "$instances"
    remaining="$(sudo systemctl list-units --plain --no-legend --state=active,activating,deactivating "$unit.socket" "$unit@*.service")" || exit 1
    [[ -z "$remaining" ]] && sudo test ! -e "$lab/peer.sock" || exit 1
    sudo rm -- "/run/systemd/system/$unit.socket" "/run/systemd/system/$unit@.service" || exit 1
    sudo systemctl daemon-reload || exit 1
  fi
  if [[ -n "$lab" ]]; then
    [[ "$lab" =~ ^/run/smm-vpreview-lab\.[A-Za-z0-9]{8}$ ]] || exit 1
    sudo rm -rf -- "$lab" || exit 1
  fi
  if [[ "$locked" == 1 ]]; then sudo rmdir "$provision" || exit 1; fi
  echo VIDEO_PREVIEW_LAB_CLEANED
  exit "$rc"
}
trap cleanup EXIT
[[ "$(sudo cat "$base/revision")" == "$staged" ]]
[[ "$(systemctl is-active "$prod.socket" || true)" == inactive ]]
[[ "$(systemctl is-enabled "$prod.socket" || true)" == disabled ]]
sudo test ! -e /run/smm-video-preview.sock
[[ "$(systemctl --user is-active "$svc")" == active ]]
[[ "$(systemctl is-active smm-video-status.socket)" == active ]]
pid="$(systemctl --user show "$svc" -p MainPID --value)"
[[ "$pid" =~ ^[1-9][0-9]*$ ]]
uid="$(id -u "$account")"
[[ "$uid" != 0 && "$uid" != 65534 && "$uid" != "$(id -u)" ]]
sudo mkdir -m 0700 "$provision"
locked=1
lab="$(sudo mktemp -d /run/smm-vpreview-lab.XXXXXXXX)"
[[ "$lab" =~ ^/run/smm-vpreview-lab\.[A-Za-z0-9]{8}$ ]]
sudo chmod 0711 "$lab"
sudo install -d -m 0755 "$lab/app"
sudo install -d -m 0700 -o "$account" -g "$account" "$lab/state" "$lab/state/input"
sudo install -m 0600 -o "$account" -g "$account" /dev/null "$lab/lock"
for p in src/runtime/video-preview-transport-candidate.ts src/runtime/video-preview-contract.ts \
  src/runtime/video-socket-input.ts src/runtime/video-validated-ranges.ts src/runtime/video-job-journal.ts \
  src/runtime/video-worker-contract.ts src/runtime/video-intake-recovery-marker.ts \
  src/providers/chatgpt-video-stage.ts src/providers/linkedin-rest-video-contract.ts \
  src/runtime/video-preview-service.ts src/runtime/video-preview-stage-probe.ts src/runtime/video-installed-storage.ts; do
  git -C "$repo" show "$rev:$p" | sudo cmp -s - "$base/$p"
  sudo install -D -m 0444 "$base/$p" "$lab/app/$p"
done
p=src/runtime/video-preview-cross-uid-lab.ts
git -C "$repo" show "$rev:$p" | sudo tee "$lab/app/$p" >/dev/null
sudo chmod 0444 "$lab/app/$p"
sudo install -m 0444 "$base/package.json" "$lab/app/package.json"
entry="$lab/app/$p"
sudo -u "$account" -- /usr/bin/node --experimental-strip-types "$entry" init "$lab"
before="$(sudo sha256sum "$lab/state/video-jobs.sqlite" "$lab/state/input/source.mp4")"
unit="smm-video-preview-lab-${lab##*.}"
[[ "$unit" =~ ^smm-video-preview-lab-[A-Za-z0-9]{8}$ ]]
# Derive temporary units from the exact installed production templates.
for p in "$prod.socket" "$prod@.service"; do
  git -C "$repo" show "$staged:deploy/video/$p" | sudo cmp -s - "/etc/systemd/system/$p"
done
units=1
sudo sed "s|/run/smm-video-preview.sock|$lab/peer.sock|" "/etc/systemd/system/$prod.socket" |
  sudo tee "/run/systemd/system/$unit.socket" >/dev/null
sudo sed -e '/^RequiresMountsFor=/d' -e '/^ConditionPathIsMountPoint=/d' \
  -e "s|^WorkingDirectory=.*|WorkingDirectory=$lab/app|" \
  -e "s|^ExecStart=.*|ExecStart=/usr/bin/flock -n -E 75 $lab/lock /usr/bin/node --experimental-strip-types $entry serve $lab|" \
  -e "s|^ReadOnlyPaths=.*|ReadOnlyPaths=$lab/state $lab/app $lab/lock|" \
  -e 's|^InaccessiblePaths=.*|InaccessiblePaths=-/etc/smm-video-intake /var/lib/smm-video-broker /var/lib/smm-video-capacity|' \
  "/etc/systemd/system/$prod@.service" | sudo tee "/run/systemd/system/$unit@.service" >/dev/null
sudo systemd-analyze verify "/run/systemd/system/$unit.socket" "/run/systemd/system/$unit@.service"
sudo systemctl daemon-reload
sudo systemctl start "$unit.socket"
[[ "$(sudo stat -c '%u:%a:%F' "$lab/peer.sock")" == "$(id -u):600:socket" ]]
sudo -u "$account" -- /usr/bin/node --input-type=module - "$lab/peer.sock" <<'JS'
import {createConnection} from 'node:net';
const s=createConnection(process.argv[2]);
const timer=setTimeout(()=>{s.destroy();process.exitCode=1;},3000);
s.once('connect',()=>{clearTimeout(timer);s.destroy();process.exitCode=1;});
s.once('error',e=>{clearTimeout(timer);if(e.code!=='EACCES')process.exitCode=1;else console.log('VIDEO_PREVIEW_OTHER_UID_DENIED');});
JS
/usr/bin/node --experimental-strip-types "$entry" client "$lab"
# Wait for the accepted instance to be reaped before the next independent probe.
for i in {1..30}; do
  [[ -z "$(sudo systemctl list-units --plain --no-legend --state=active,activating,deactivating "$unit@*.service")" ]] && break
  sleep 0.2
done
[[ -z "$(sudo systemctl list-units --plain --no-legend --state=active,activating,deactivating "$unit@*.service")" ]]
/usr/bin/node --experimental-strip-types "$entry" wrong-digest "$lab"
[[ "$(sudo sha256sum "$lab/state/video-jobs.sqlite" "$lab/state/input/source.mp4")" == "$before" ]]
[[ "$(systemctl --user show "$svc" -p MainPID --value)" == "$pid" ]]
[[ "$(systemctl is-active smm-video-status.socket)" == active ]]
[[ "$(systemctl is-active "$prod.socket" || true)" == inactive ]]
sudo test ! -e /run/smm-video-preview.sock
echo VIDEO_PREVIEW_SYNTHETIC_LAB_OK
echo NO_GATEWAY_CHANGE
echo NO_REAL_VIDEO_TRANSFER
echo NO_PUBLICATION
