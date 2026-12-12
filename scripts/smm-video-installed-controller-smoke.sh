#!/usr/bin/env bash
# Copyright (c) 2026 Eduardo Yauri. All rights reserved.
# Rehearse installed decoder only. No permanent changes, real assets or provider.
set -Eeuo pipefail
umask 077
export LC_ALL=C SYSTEMD_PAGER=cat
[[ "$(id -u)" != 0 && "$#" == 0 ]]
repo="$(git rev-parse --show-toplevel)"
rev="$(git -C "$repo" rev-parse HEAD)"
staged=76b1b8dc7bd5658eddbfdcefd4509ae11a922091
account=smm-video-broker
base=/opt/smm-video-decoder
state=/var/lib/smm-video-broker
socket=smm-video-decoder.socket
unit=smm-video-decoder@.service
lock=/run/lock/smm-video-decoder-provision
sudo -v
sudo mkdir -m 0700 "$lock"
scratch=""
lab=""
started=0
fixture_installed=0
cleanup(){
  local rc=$?
  trap - EXIT
  if [[ "$started" == 1 ]]; then
    if ! stop_decoder; then
      echo VIDEO_CONTROLLER_CLEANUP_BLOCKED >&2
      echo "Retain the synthetic fixture, lab and lock until worker termination is verified." >&2
      exit 1
    fi
  fi
  if [[ "$fixture_installed" == 1 ]]; then
    sudo cmp -s "$scratch/source.mp4" "$state/input/source.mp4" || {
      echo VIDEO_CONTROLLER_FIXTURE_CHANGED >&2; exit 1;
    }
    sudo rm -- "$state/input/source.mp4"
  fi
  if [[ -n "$lab" ]]; then
    [[ "$lab" =~ ^/var/tmp/smm-vcontroller-lab\.[A-Za-z0-9]{8}$ ]]
    sudo rm -rf -- "$lab"
  fi
  if [[ -n "$scratch" ]]; then rm -rf -- "$scratch"; fi
  sudo rmdir "$lock"
  echo VIDEO_CONTROLLER_REHEARSAL_CLEANED
  exit "$rc"
}
stop_decoder(){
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
trap cleanup EXIT
[[ "$(sudo stat -c '%u:%a:%F' "$base/revision")" == '0:444:regular file' ]]
[[ "$(sudo cat "$base/revision")" == "$staged" ]]
[[ "$(systemctl is-enabled "$socket" || true)" == disabled ]]
[[ "$(systemctl is-active "$socket" || true)" == inactive ]]
remaining="$(sudo systemctl list-units --plain --no-legend --state=active,activating,deactivating "$socket" 'smm-video-decoder@*.service')"
[[ -z "$remaining" ]]
sudo test ! -e /run/smm-video-decoder.sock
sudo test ! -L /run/smm-video-decoder.sock
for p in "$socket" "$unit"; do
  [[ "$(sudo stat -c '%u:%a:%F' "/etc/systemd/system/$p")" == '0:644:regular file' ]]
  git -C "$repo" show "$staged:deploy/video/$p" | sudo cmp -s - "/etc/systemd/system/$p"
done
for p in src/runtime/video-decoder-stdio.ts src/runtime/video-worker-contract.ts src/runtime/video-validation-candidate.ts src/providers/chatgpt-video-stage.ts src/providers/linkedin-rest-video-contract.ts; do
  git -C "$repo" show "$staged:$p" | sudo cmp -s - "$base/root/app/$p"
done
uid="$(id -u "$account")"
[[ "$uid" != 0 && "$uid" != 65534 && "$uid" != "$(id -u)" ]]
[[ "$(id -Gn "$account")" == "$account" ]]
[[ "$(getent passwd "$account" | cut -d: -f6-7)" == /nonexistent:/usr/sbin/nologin ]]
[[ "$(sudo passwd -S "$account" | awk '{print $2}')" == L ]]
[[ "$(sudo stat -c '%u:%a:%F' "$state")" == "$uid:700:directory" ]]
[[ "$(sudo stat -c '%u:%a:%F' "$state/input")" == "$uid:700:directory" ]]
[[ "$(sudo find "$state" -mindepth 1 -maxdepth 1 -printf '%f\n')" == input ]]
[[ -z "$(sudo find "$state/input" -mindepth 1 -maxdepth 1 -print -quit)" ]]
if sudo pgrep -u "$uid" >/dev/null; then echo VIDEO_CONTROLLER_ACCOUNT_BUSY >&2; exit 1; else [[ "$?" == 1 ]]; fi
echo VIDEO_INSTALLED_STAGE_VERIFIED
scratch="$(mktemp -d)"
lab="$(sudo mktemp -d /var/tmp/smm-vcontroller-lab.XXXXXXXX)"
[[ "$lab" =~ ^/var/tmp/smm-vcontroller-lab\.[A-Za-z0-9]{8}$ ]]
sudo chmod 0711 "$lab"
sudo install -d -m 0700 -o "$account" -g "$account" "$lab/journal"
sudo install -d -m 0755 "$lab/app"
for p in src/runtime/video-installed-controller-smoke.ts src/runtime/video-fixed-input-controller.ts \
  src/runtime/video-job-journal.ts src/runtime/video-worker-socket.ts src/runtime/video-worker-contract.ts \
  src/providers/chatgpt-video-stage.ts src/providers/linkedin-rest-video-contract.ts; do
  mkdir -p "$scratch/$(dirname "$p")"
  git -C "$repo" show "$rev:$p" > "$scratch/$p"
  sudo install -D -m 0444 "$scratch/$p" "$lab/app/$p"
  sudo cmp -s "$scratch/$p" "$lab/app/$p"
done
printf '%s\n' '{"type":"module"}' > "$scratch/package.json"
sudo install -m 0444 "$scratch/package.json" "$lab/app/package.json"
/usr/bin/ffmpeg -nostdin -v error -f lavfi -i color=c=black:s=128x192:r=24 \
  -f lavfi -i sine=frequency=440:sample_rate=48000 -t 2 -c:v libx264 -threads 2 \
  -pix_fmt yuv420p -c:a aac -ac 2 -movflags +faststart "$scratch/source.mp4"
bytes="$(stat -c %s "$scratch/source.mp4")"
sha="$(sha256sum "$scratch/source.mp4" | cut -d' ' -f1)"
sudo install -m 0444 "$scratch/source.mp4" "$state/input/source.mp4"
fixture_installed=1
started=1
sudo systemctl start "$socket"
[[ "$(sudo stat -c '%u:%a' /run/smm-video-decoder.sock)" == "$uid:600" ]]
sudo -u "$account" -- /usr/bin/node --experimental-strip-types \
  "$lab/app/src/runtime/video-installed-controller-smoke.ts" "$lab/journal" "$sha" "$bytes"
sudo cmp -s "$scratch/source.mp4" "$state/input/source.mp4"
stop_decoder
started=0
sudo rm -- "$state/input/source.mp4"
fixture_installed=0
[[ "$(systemctl is-enabled "$socket" || true)" == disabled ]]
[[ "$(systemctl is-active "$socket" || true)" == inactive ]]
[[ "$(sudo find "$state" -mindepth 1 -maxdepth 1 -printf '%f\n')" == input ]]
[[ -z "$(sudo find "$state/input" -mindepth 1 -maxdepth 1 -print -quit)" ]]
echo VIDEO_INSTALLED_CONTROLLER_HOST_DIGEST_OK
echo VIDEO_PRODUCTION_JOURNAL_UNCHANGED
echo VIDEO_DECODER_SOCKET_DISABLED
echo NO_GATEWAY_CHANGE
echo NO_REAL_VIDEO_TRANSFER
echo NO_PUBLICATION
