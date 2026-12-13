#!/usr/bin/env bash
# Copyright (c) 2026 Eduardo Yauri. All rights reserved.
# Exact source staging only. No socket start/enable, media bytes or provider calls.
set -Eeuo pipefail
umask 077
export LC_ALL=C SYSTEMD_PAGER=cat
[[ "$(id -un)" == ubuntu && "$(hostname -s)" == kairoseth-devops-01 && "$#" == 2 ]]
mode="$1"
[[ "$mode" == preflight-only || "$mode" == stage-disabled ]]
rev="$2"
[[ "$rev" =~ ^[a-f0-9]{40}$ ]]
repo="$(git rev-parse --show-toplevel)"
[[ "$(git -C "$repo" rev-parse HEAD)" == "$rev" ]]
account=smm-video-broker
state=/var/lib/smm-video-broker
base=/opt/smm-video-preview
unit=smm-video-preview
probe=smm-video-preview-stage-probe.service
socket=/run/smm-video-preview.sock
provision=/run/lock/smm-video-decoder-provision
svc=smm-public-connection.service
scratch=""
made_base=0
made_socket=0
made_service=0
made_probe=0
locked=0
success=0
sudo -v
cleanup(){
  local rc=$?
  trap - EXIT
  if [[ "$made_probe" == 1 ]]; then
    sudo systemctl stop "$probe" || { echo VIDEO_PREVIEW_RECOVERY_REQUIRED >&2; exit 1; }
    sudo rm -- "/run/systemd/system/$probe" || exit 1
    sudo systemctl daemon-reload || exit 1
  fi
  if [[ "$success" != 1 ]]; then
    if [[ "$made_socket" == 1 ]]; then sudo rm -- "/etc/systemd/system/$unit.socket" || exit 1; fi
    if [[ "$made_service" == 1 ]]; then sudo rm -- "/etc/systemd/system/$unit@.service" || exit 1; fi
    if [[ "$made_socket" == 1 || "$made_service" == 1 ]]; then sudo systemctl daemon-reload || exit 1; fi
    if [[ "$made_base" == 1 ]]; then sudo rm -rf -- "$base" || exit 1; fi
  fi
  if [[ -n "$scratch" ]]; then rm -rf -- "$scratch"; fi
  if [[ "$locked" == 1 ]]; then sudo rmdir "$provision" || exit 1; fi
  exit "$rc"
}
trap cleanup EXIT
uid="$(id -u "$account")"
[[ "$uid" != 0 && "$uid" != 65534 && "$uid" != "$(id -u)" ]]
[[ "$(id -Gn "$account")" == "$account" ]]
[[ "$(getent passwd "$account" | cut -d: -f6-7)" == /nonexistent:/usr/sbin/nologin ]]
[[ "$(sudo passwd -S "$account" | awk '{print $2}')" == L ]]
[[ "$(systemctl --user is-active "$svc")" == active ]]
[[ "$(systemctl is-active smm-video-status.socket)" == active ]]
mountunit="$(systemd-escape --path --suffix=mount "$state/input")"
[[ "$(systemctl is-active "$mountunit")" == active ]]
[[ "$(sudo stat -c '%u:%a:%F' "$state")" == "$uid:700:directory" ]]
[[ "$(sudo stat -c '%u:%a:%F' "$state/input")" == "$uid:700:directory" ]]
[[ "$(sudo stat -c '%u:%a:%F' "$state/video-jobs.sqlite")" == "$uid:600:regular file" ]]
for p in "$base" "$socket" "/etc/systemd/system/sockets.target.wants/$unit.socket" "/run/systemd/system/$probe"; do
  sudo test ! -e "$p"; sudo test ! -L "$p"
done
for dir in /usr/lib/systemd/system /lib/systemd/system /usr/local/lib/systemd/system /etc/systemd/system /run/systemd/system; do
  for p in "$unit.socket" "$unit@.service" "$unit.socket.d" "$unit@.service.d" "$probe" "$probe.d"; do
    sudo test ! -e "$dir/$p"; sudo test ! -L "$dir/$p"
  done
done
[[ "$(systemctl show "$unit.socket" -p LoadState --value || true)" == not-found ]]
[[ "$(systemctl show "$unit@preflight.service" -p FragmentPath --value)" == "" ]]
echo VIDEO_PREVIEW_FRESH_PREFLIGHT_OK
if [[ "$mode" == preflight-only ]]; then
  echo NO_CONFIGURATION_CHANGE
  success=1
  exit 0
fi
sudo mkdir -m 0700 "$provision"
locked=1
pid="$(systemctl --user show "$svc" -p MainPID --value)"
[[ "$pid" =~ ^[1-9][0-9]*$ ]]
# No hashing or reading the live media/journal. The namespace probe checks
# metadata only; no need to require the existing broker slot to be empty.
scratch="$(mktemp -d)"
sudo mkdir -m 0755 "$base"
made_base=1
for p in src/runtime/video-preview-service.ts src/runtime/video-preview-stage-probe.ts \
  src/runtime/video-preview-transport-candidate.ts src/runtime/video-preview-contract.ts \
  src/runtime/video-socket-input.ts src/runtime/video-validated-ranges.ts \
  src/runtime/video-installed-storage.ts src/runtime/video-job-journal.ts \
  src/runtime/video-worker-contract.ts src/runtime/video-intake-recovery-marker.ts \
  src/providers/chatgpt-video-stage.ts src/providers/linkedin-rest-video-contract.ts; do
  mkdir -p "$scratch/$(dirname "$p")"
  git -C "$repo" show "$rev:$p" > "$scratch/$p"
  sudo install -D -m 0444 "$scratch/$p" "$base/$p"
  sudo cmp -s "$scratch/$p" "$base/$p"
done
printf '%s\n' '{"type":"module"}' > "$scratch/package.json"
sudo install -m 0444 "$scratch/package.json" "$base/package.json"
for p in "$unit.socket" "$unit@.service"; do
  git -C "$repo" show "$rev:deploy/video/$p" > "$scratch/$p"
done
sudo install -m 0644 "$scratch/$unit.socket" "/etc/systemd/system/$unit.socket"
made_socket=1
sudo install -m 0644 "$scratch/$unit@.service" "/etc/systemd/system/$unit@.service"
made_service=1
# Exact same sandbox and flock. Only entrypoint and socket stdio replaced.
sed -e 's|video-preview-service.ts$|video-preview-stage-probe.ts|' \
  -e 's/^Type=exec$/Type=oneshot\nRemainAfterExit=yes/' \
  -e 's/^RuntimeMaxSec=16s$/TimeoutStartSec=20s/' \
  -e 's/^StandardInput=socket$/StandardInput=null/' \
  -e 's/^StandardOutput=socket$/StandardOutput=journal/' \
  "$scratch/$unit@.service" > "$scratch/$probe"
grep -q 'video-preview-stage-probe.ts$' "$scratch/$probe"
sudo install -m 0644 "$scratch/$probe" "/run/systemd/system/$probe"
made_probe=1
sudo systemd-analyze verify "/etc/systemd/system/$unit.socket" "/etc/systemd/system/$unit@.service" "/run/systemd/system/$probe"
sudo systemctl daemon-reload
if ! sudo systemctl start "$probe"; then
  sudo systemctl show "$probe" -p Result -p ExecMainCode -p ExecMainStatus -p ActiveState -p SubState >&2 || true
  invocation="$(systemctl show "$probe" -p InvocationID --value || true)"
  if [[ "$invocation" =~ ^[a-f0-9]{32}$ && "$invocation" != 00000000000000000000000000000000 ]]; then
    sudo journalctl "_SYSTEMD_INVOCATION_ID=$invocation" --no-pager -n 40 -o cat >&2 || true
  fi
  exit 1
fi
[[ "$(systemctl show "$probe" -p SubState --value)" == exited ]]
[[ "$(systemctl show "$probe" -p Result --value)" == success ]]
[[ "$(systemctl show "$probe" -p ExecMainStatus --value)" == 0 ]]
invocation="$(systemctl show "$probe" -p InvocationID --value)"
[[ "$invocation" =~ ^[a-f0-9]{32}$ ]]
sudo journalctl "_SYSTEMD_INVOCATION_ID=$invocation" --no-pager -o cat | grep -Fx VIDEO_PREVIEW_READ_ONLY_NAMESPACE_OK
sudo systemctl stop "$probe"
sudo rm -- "/run/systemd/system/$probe"
made_probe=0
sudo systemctl daemon-reload
[[ "$(systemctl is-active "$unit.socket" || true)" == inactive ]]
[[ "$(systemctl is-enabled "$unit.socket" || true)" == disabled ]]
sudo test ! -e "$socket"; sudo test ! -L "$socket"
[[ "$(systemctl --user show "$svc" -p MainPID --value)" == "$pid" ]]
[[ "$(systemctl is-active smm-video-status.socket)" == active ]]
printf '%s\n' "$rev" > "$scratch/revision"
sudo install -m 0444 "$scratch/revision" "$base/revision"
success=1
echo VIDEO_PREVIEW_STAGED_DISABLED
echo NO_GATEWAY_CHANGE
echo NO_REAL_VIDEO_TRANSFER
echo NO_PUBLICATION
