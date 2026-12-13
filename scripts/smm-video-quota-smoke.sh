#!/usr/bin/env bash
# Copyright (c) 2026 Eduardo Yauri. All rights reserved.
# Synthetic-only lab: dedicated disk-backed ext4 volume and cooperative flock.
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
sudo -v
sudo mkdir -m 0700 "$provision_lock"
cleanup(){
  local rc=$?
  trap - EXIT
  if [[ "$rc" != 0 ]]; then printf 'VIDEO_QUOTA_FAILED_AT=%s RC=%s\n' "$stage" "$rc" >&2; fi
  # Never recursively remove a mounted filesystem or a live loop backing file.
  if [[ "$mounted" == 1 ]] || { [[ -n "$lab" ]] && mountpoint -q "$lab/volume"; }; then
    if [[ "$(findmnt -rn -M "$lab/volume" -o SOURCE)" != "$loop" ]] ||
       ! sudo umount -- "$lab/volume"; then
      echo VIDEO_QUOTA_CLEANUP_BLOCKED >&2
      exit 1
    fi
  fi
  if [[ -n "$loop" ]]; then
    if ! sudo losetup -d "$loop"; then
      echo VIDEO_QUOTA_LOOP_CLEANUP_BLOCKED >&2
      exit 1
    fi
  fi
  if [[ -n "$lab" ]]; then
    [[ "$lab" =~ ^/var/tmp/smm-vquota-lab\.[A-Za-z0-9]{8}$ ]] || exit 1
    if mountpoint -q "$lab/volume" || [[ -n "$(sudo losetup -j "$lab/capacity.ext4")" ]]; then
      echo VIDEO_QUOTA_CLEANUP_BLOCKED >&2
      exit 1
    fi
    sudo rm -rf -- "$lab"
  fi
  if [[ -n "$scratch" ]]; then rm -rf -- "$scratch"; fi
  sudo rmdir "$provision_lock"
  echo VIDEO_QUOTA_LAB_CLEANED
  exit "$rc"
}
trap cleanup EXIT
for cmd in fallocate mkfs.ext4 losetup mount umount findmnt mountpoint flock; do command -v "$cmd" >/dev/null; done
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
[[ "$avail" =~ ^[0-9]+$ && "$avail" -ge 536870912 ]]
echo VIDEO_QUOTA_PRODUCTION_BASELINE_VERIFIED
stage=allocate-lab
scratch="$(mktemp -d)"
lab="$(sudo mktemp -d /var/tmp/smm-vquota-lab.XXXXXXXX)"
[[ "$lab" =~ ^/var/tmp/smm-vquota-lab\.[A-Za-z0-9]{8}$ ]]
sudo chmod 0711 "$lab"
sudo install -d -m 0755 "$lab/app"
sudo install -d -m 0700 "$lab/volume"
for p in src/runtime/video-quota-smoke.ts src/runtime/video-private-intake.ts \
  src/runtime/video-intake-recovery.ts src/runtime/video-job-journal.ts \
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
echo VIDEO_QUOTA_DISK_VOLUME_READY
stage=synthetic-transfer
sudo -u "$account" -- /usr/bin/flock -n -E 75 "$lab/broker.lock" \
  /usr/bin/node --experimental-strip-types "$lab/app/src/runtime/video-quota-smoke.ts" \
  "$lab/volume" "$lab/broker.lock"
stage=verify-production
[[ "$(systemctl --user show "$svc" -p MainPID --value)" == "$pid" ]]
[[ "$(systemctl --user is-active "$svc")" == active ]]
[[ "$(systemctl is-active smm-video-status.socket)" == active ]]
[[ "$(systemctl is-active smm-video-decoder.socket || true)" == inactive ]]
[[ -z "$(sudo find "$state/input" -mindepth 1 -maxdepth 1 -print -quit)" ]]
[[ "$(sudo sha256sum "$state/video-jobs.sqlite" | cut -d' ' -f1)" == "$db_before" ]]
echo VIDEO_QUOTA_PRODUCTION_JOURNAL_UNCHANGED
echo NO_GATEWAY_CHANGE
echo NO_REAL_VIDEO_TRANSFER
echo NO_PUBLICATION
