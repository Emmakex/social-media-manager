#!/usr/bin/env bash
# Copyright (c) 2026 Eduardo Yauri. All rights reserved.
# Synthetic-only end-to-end lab with a private temporary decoder socket and capped volume.
set -Eeuo pipefail
umask 077
export LC_ALL=C SYSTEMD_PAGER=cat
[[ "$(id -un)" == ubuntu && "$(hostname -s)" == kairoseth-devops-01 && "$#" == 0 ]]
repo="$(git rev-parse --show-toplevel)"
rev="$(git -C "$repo" rev-parse HEAD)"
account=smm-video-broker
state=/var/lib/smm-video-broker
svc=smm-public-connection.service
provision_lock=/run/lock/smm-video-decoder-provision
stage=preflight
lab=""
scratch=""
loop=""
mounted=0
units=0
unit=""
staged=76b1b8dc7bd5658eddbfdcefd4509ae11a922091
base=/opt/smm-video-decoder
sudo -v
sudo mkdir -m 0700 "$provision_lock"
cleanup(){
  local rc=$?
  trap - EXIT
  if [[ "$rc" != 0 ]]; then printf 'VIDEO_E2E_FAILED_AT=%s RC=%s\n' "$stage" "$rc" >&2; fi
  if [[ "$units" == 1 ]]; then
    if ! stop_lab_decoder; then
      echo VIDEO_E2E_WORKER_CLEANUP_BLOCKED >&2
      exit 1
    fi
    sudo rm -- "/run/systemd/system/$unit.socket" "/run/systemd/system/$unit@.service"
    sudo systemctl daemon-reload
  fi
  # Never recursively remove a mounted filesystem or a live loop backing file.
  if [[ "$mounted" == 1 ]] || { [[ -n "$lab" ]] && mountpoint -q "$lab/volume"; }; then
    if [[ "$(findmnt -rn -M "$lab/volume" -o SOURCE)" != "$loop" ]] ||
       ! sudo umount -- "$lab/volume"; then
      echo VIDEO_E2E_CLEANUP_BLOCKED >&2
      exit 1
    fi
  fi
  if [[ -n "$loop" ]]; then
    if ! sudo losetup -d "$loop"; then
      echo VIDEO_E2E_LOOP_CLEANUP_BLOCKED >&2
      exit 1
    fi
  fi
  if [[ -n "$lab" ]]; then
    [[ "$lab" =~ ^/var/tmp/smm-ve2e-lab\.[A-Za-z0-9]{8}$ ]] || exit 1
    if mountpoint -q "$lab/volume" || [[ -n "$(sudo losetup -j "$lab/capacity.ext4")" ]]; then
      echo VIDEO_E2E_CLEANUP_BLOCKED >&2
      exit 1
    fi
    sudo rm -rf -- "$lab"
  fi
  if [[ -n "$scratch" ]]; then rm -rf -- "$scratch"; fi
  sudo rmdir "$provision_lock"
  echo VIDEO_E2E_LAB_CLEANED
  exit "$rc"
}
stop_lab_decoder(){
  sudo systemctl stop "$unit.socket" || return 1
  local remaining instances name
  instances="$(sudo systemctl list-units --plain --no-legend --state=active,activating,deactivating "$unit@*.service")" || return 1
  while read -r name _; do
    [[ -z "$name" ]] && continue
    [[ "$name" == "$unit@"*.service ]] || return 1
    sudo systemctl stop "$name" || return 1
  done <<< "$instances"
  remaining="$(sudo systemctl list-units --plain --no-legend --state=active,activating,deactivating "$unit.socket" "$unit@*.service")" || return 1
  [[ -z "$remaining" ]] && sudo test ! -e "$lab/socket/video-worker.sock" && sudo test ! -L "$lab/socket/video-worker.sock"
}
trap cleanup EXIT
for cmd in fallocate mkfs.ext4 losetup mount umount findmnt mountpoint flock ffmpeg python3 timeout; do command -v "$cmd" >/dev/null; done
uid="$(id -u "$account")"
[[ "$uid" != 0 && "$uid" != 65534 && "$uid" != "$(id -u)" ]]
[[ "$(id -Gn "$account")" == "$account" ]]
[[ "$(systemctl --user is-active "$svc")" == active ]]
[[ "$(systemctl is-active smm-video-status.socket)" == active ]]
[[ "$(systemctl is-active smm-video-decoder.socket || true)" == inactive ]]
[[ "$(systemctl is-enabled smm-video-decoder.socket || true)" == disabled ]]
[[ -z "$(sudo systemctl list-units --plain --no-legend --state=active,activating,deactivating 'smm-video-decoder@*.service')" ]]
pid="$(systemctl --user show "$svc" -p MainPID --value)"
[[ "$pid" =~ ^[1-9][0-9]*$ ]]
[[ -z "$(sudo find "$state/input" -mindepth 1 -maxdepth 1 -print -quit)" ]]
db_before="$(sudo sha256sum "$state/video-jobs.sqlite" | cut -d' ' -f1)"
avail="$(df -B1 --output=avail /var/tmp | tail -n 1 | tr -d ' ')"
[[ "$avail" =~ ^[0-9]+$ && "$avail" -ge 805306368 ]]
[[ "$(sudo cat "$base/revision")" == "$staged" ]]
for p in src/runtime/video-decoder-stdio.ts src/runtime/video-worker-contract.ts src/runtime/video-validation-candidate.ts src/providers/chatgpt-video-stage.ts src/providers/linkedin-rest-video-contract.ts; do
  git -C "$repo" show "$staged:$p" | sudo cmp -s - "$base/root/app/$p"
done
for p in smm-video-decoder.socket smm-video-decoder@.service; do
  git -C "$repo" show "$staged:deploy/video/$p" | sudo cmp -s - "/etc/systemd/system/$p"
done
echo VIDEO_E2E_PRODUCTION_BASELINE_VERIFIED
stage=allocate-lab
scratch="$(mktemp -d /var/tmp/smm-ve2e-scratch.XXXXXXXX)"
lab="$(sudo mktemp -d /var/tmp/smm-ve2e-lab.XXXXXXXX)"
[[ "$lab" =~ ^/var/tmp/smm-ve2e-lab\.[A-Za-z0-9]{8}$ ]]
sudo chmod 0711 "$lab"
sudo install -d -m 0755 "$lab/app"
sudo install -d -m 0700 "$lab/volume"
for p in src/runtime/video-full-e2e-smoke.ts src/runtime/video-private-intake.ts \
  src/runtime/video-fixed-input-controller.ts src/runtime/video-worker-socket.ts src/runtime/video-job-journal.ts \
  src/runtime/video-worker-contract.ts src/providers/chatgpt-video-stage.ts \
  src/providers/linkedin-rest-video-contract.ts; do
  mkdir -p "$scratch/$(dirname "$p")"
  git -C "$repo" show "$rev:$p" > "$scratch/$p"
  sudo install -D -m 0444 "$scratch/$p" "$lab/app/$p"
  sudo cmp -s "$scratch/$p" "$lab/app/$p"
done
printf '%s\n' '{"type":"module"}' > "$scratch/package.json"
sudo install -m 0444 "$scratch/package.json" "$lab/app/package.json"
sudo install -m 0600 -o "$account" -g "$account" /dev/null "$lab/broker.lock"
stage=generate-fixture
# Synthetic black frames and tone; no user video. Bound encode time and file size.
( ulimit -f 163840; timeout --kill-after=5s 240s /usr/bin/ffmpeg -nostdin -v error \
  -f lavfi -i color=c=black:s=1080x1920:r=24 \
  -f lavfi -i sine=frequency=440:sample_rate=48000 -t 243 -c:v libx264 -preset ultrafast -threads 2 \
  -pix_fmt yuv420p -c:a aac -ac 2 -movflags +faststart "$scratch/fixture.mp4" )
# Append one standards-compliant MP4 free box to match exact original byte count.
# This tests full byte transport and native decode but not original visual complexity.
python3 - "$scratch/fixture.mp4" <<'PY'
import os, struct, sys
p=sys.argv[1]
n=149254193-os.stat(p).st_size
assert 8<=n<=149254193
with open(p,'ab') as f:
    f.write(struct.pack('>I4s',n,b'free'))
    n-=8
    block=b'\0'*65536
    while n:
        k=min(n,len(block))
        f.write(block[:k])
        n-=k
    f.flush()
    os.fsync(f.fileno())
assert os.stat(p).st_size==149254193
PY
sha="$(sha256sum "$scratch/fixture.mp4" | cut -d' ' -f1)"
sudo install -m 0444 "$scratch/fixture.mp4" "$lab/fixture.mp4"
sudo cmp -s "$scratch/fixture.mp4" "$lab/fixture.mp4"
rm -- "$scratch/fixture.mp4"
echo VIDEO_E2E_SYNTHETIC_MP4_READY
stage=allocate-capacity
image="$lab/capacity.ext4"
sudo fallocate -l 201326592 "$image"
sudo chmod 0600 "$image"
[[ "$(sudo stat -c '%u:%a:%s' "$image")" == '0:600:201326592' ]]
blocks="$(sudo stat -c %b "$image")"
(( blocks * 512 >= 201326592 ))
# Small fixed-file workload: deterministic geometry instead of host defaults.
# Keep the 192 MiB backing cap and an 8 MiB ext4 journal.
sudo mkfs.ext4 -q -F -b 4096 -N 1024 -J size=8 -m 0 \
  -E nodiscard,lazy_itable_init=0,lazy_journal_init=0 "$image"
blocks="$(sudo stat -c %b "$image")"
(( blocks * 512 >= 201326592 ))
stage=mount-lab
loop="$(sudo losetup --find --show --nooverlap "$image")"
[[ "$loop" =~ ^/dev/loop[0-9]+$ ]]
sudo mount -t ext4 -o nodev,nosuid,noexec "$loop" "$lab/volume"
mounted=1
[[ "$(findmnt -rn -M "$lab/volume" -o SOURCE)" == "$loop" ]]
[[ "$(findmnt -rn -M "$lab/volume" -o FSTYPE)" == ext4 ]]
options=", $(findmnt -rn -M "$lab/volume" -o OPTIONS),"
for opt in nodev nosuid noexec; do [[ "$options" == *",$opt,"* ]]; done
sudo rmdir "$lab/volume/lost+found"
sudo chown "$account:$account" "$lab/volume"
sudo chmod 0700 "$lab/volume"
[[ "$(sudo stat -c '%u:%a' "$lab/volume")" == "$uid:700" ]]
echo VIDEO_E2E_DISK_VOLUME_READY
stage=temporary-decoder
sudo install -d -m 0700 -o "$account" -g "$account" "$lab/socket"
unit="smm-video-e2e-${lab##*.}"
[[ "$unit" =~ ^smm-video-e2e-[A-Za-z0-9]{8}$ ]]
sudo test ! -e "/run/systemd/system/$unit.socket"
sudo test ! -e "/run/systemd/system/$unit@.service"
sudo test ! -L "/run/systemd/system/$unit.socket"
sudo test ! -L "/run/systemd/system/$unit@.service"
git -C "$repo" show "$staged:deploy/video/smm-video-decoder.socket" |
  sed "s|^ListenStream=/run/smm-video-decoder.sock$|ListenStream=$lab/socket/video-worker.sock|" > "$scratch/decoder.socket"
git -C "$repo" show "$staged:deploy/video/smm-video-decoder@.service" |
  sed "s|^BindReadOnlyPaths=/var/lib/smm-video-broker/input/source.mp4:/input/source.mp4$|BindReadOnlyPaths=$lab/volume/input/source.mp4:/input/source.mp4|" > "$scratch/decoder@.service"
grep -Fxq "ListenStream=$lab/socket/video-worker.sock" "$scratch/decoder.socket"
grep -Fxq "BindReadOnlyPaths=$lab/volume/input/source.mp4:/input/source.mp4" "$scratch/decoder@.service"
units=1
sudo install -m 0644 "$scratch/decoder.socket" "/run/systemd/system/$unit.socket"
sudo install -m 0644 "$scratch/decoder@.service" "/run/systemd/system/$unit@.service"
sudo systemctl daemon-reload
sudo systemctl start "$unit.socket"
[[ "$(sudo stat -c '%u:%a:%F' "$lab/socket/video-worker.sock")" == "$uid:600:socket" ]]
stage=synthetic-transfer-and-decode
sudo -u "$account" -- /usr/bin/flock -n -E 75 "$lab/broker.lock" \
  /usr/bin/node --experimental-strip-types "$lab/app/src/runtime/video-full-e2e-smoke.ts" \
  "$lab/volume" "$sha"
stage=stop-lab-decoder
stop_lab_decoder
echo VIDEO_E2E_WORKER_STOPPED
stage=verify-production
[[ "$(systemctl --user show "$svc" -p MainPID --value)" == "$pid" ]]
[[ "$(systemctl --user is-active "$svc")" == active ]]
[[ "$(systemctl is-active smm-video-status.socket)" == active ]]
[[ "$(systemctl is-active smm-video-decoder.socket || true)" == inactive ]]
[[ -z "$(sudo find "$state/input" -mindepth 1 -maxdepth 1 -print -quit)" ]]
[[ "$(sudo sha256sum "$state/video-jobs.sqlite" | cut -d' ' -f1)" == "$db_before" ]]
echo VIDEO_E2E_PRODUCTION_JOURNAL_UNCHANGED
echo NO_GATEWAY_CHANGE
echo NO_REAL_VIDEO_TRANSFER
echo NO_PUBLICATION
