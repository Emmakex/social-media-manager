#!/usr/bin/env bash
# Copyright (c) 2026 Eduardo Yauri. All rights reserved.
# Storage-only candidate. Never enables intake, decoder or provider operations.
set -Eeuo pipefail
umask 077
export LC_ALL=C SYSTEMD_PAGER=cat
[[ "$(id -un)" == ubuntu && "$(hostname -s)" == kairoseth-devops-01 ]]
[[ "$#" == 1 && ( "$1" == preflight-only || "$1" == stage-storage-only ) ]]
mode="$1"
repo="$(git rev-parse --show-toplevel)"
rev="$(git -C "$repo" rev-parse HEAD)"
account=smm-video-broker
state=/var/lib/smm-video-broker
input="$state/input"
storage=/var/lib/smm-video-capacity
image="$storage/input.ext4"
svc=smm-public-connection.service
lock=/run/lock/smm-video-decoder-provision
unit="$(systemd-escape --path --suffix=mount "$input")"
unit_path="/etc/systemd/system/$unit"
stage=preflight
scratch=""
changed=0
complete=0
sudo -v
sudo mkdir -m 0700 "$lock"
cleanup(){
  local rc=$?
  trap - EXIT
  if [[ "$rc" != 0 ]]; then
    printf 'VIDEO_STORAGE_FAILED_AT=%s RC=%s\n' "$stage" "$rc" >&2
  fi
  if [[ -n "$scratch" ]]; then rm -rf -- "$scratch"; fi
  if [[ "$changed" == 1 && "$complete" != 1 ]]; then
    # Retain exact artifacts and lock for operator reconciliation on ambiguous
    # failure. Never auto-unmount or remove a potentially occupied volume.
    echo VIDEO_STORAGE_RECOVERY_REQUIRED >&2
    exit 1
  fi
  sudo rmdir "$lock"
  exit "$rc"
}
trap cleanup EXIT
for cmd in fallocate mkfs.ext4 losetup findmnt mountpoint systemd-escape flock; do command -v "$cmd" >/dev/null; done
uid="$(id -u "$account")"
gid="$(id -g "$account")"
[[ "$uid" != 0 && "$uid" != 65534 && "$uid" != "$(id -u)" ]]
[[ "$(id -Gn "$account")" == "$account" ]]
[[ "$(getent passwd "$account" | cut -d: -f6-7)" == /nonexistent:/usr/sbin/nologin ]]
[[ "$(sudo passwd -S "$account" | awk '{print $2}')" == L ]]
[[ "$(systemctl --user is-active "$svc")" == active ]]
[[ "$(systemctl is-active smm-video-status.socket)" == active ]]
[[ "$(systemctl is-active smm-video-decoder.socket || true)" == inactive ]]
[[ "$(systemctl is-enabled smm-video-decoder.socket || true)" == disabled ]]
[[ -z "$(sudo systemctl list-units --plain --no-legend --state=active,activating,deactivating 'smm-video-decoder@*.service')" ]]
pid="$(systemctl --user show "$svc" -p MainPID --value)"
[[ "$pid" =~ ^[1-9][0-9]*$ ]]
systemctl --user show "$svc" -p ExecStart --value | grep -q -- '--multimedia-video-status'
[[ "$(sudo stat -c '%u:%a:%F' "$state")" == "$uid:700:directory" ]]
[[ "$(sudo stat -c '%u:%a:%F' "$input")" == "$uid:700:directory" ]]
[[ "$(sudo realpath -e "$state")" == "$state" ]]
[[ "$(sudo realpath -e "$input")" == "$input" ]]
[[ "$(sudo stat -c '%u:%a:%F' "$state/video-jobs.sqlite")" == "$uid:600:regular file" ]]
[[ -z "$(sudo find "$input" -mindepth 1 -maxdepth 1 -print -quit)" ]]
[[ "$(sudo find "$state" -mindepth 1 -maxdepth 1 -printf '%f\n' | sort)" == "$(printf '%s\n' input video-jobs.sqlite | sort)" ]]
db_before="$(sudo sha256sum "$state/video-jobs.sqlite" | cut -d' ' -f1)"
for p in "$storage" "$unit_path"; do sudo test ! -e "$p"; sudo test ! -L "$p"; done
[[ -z "$(systemctl show "$unit" -p FragmentPath --value || true)" ]]
if sudo mountpoint -q "$input"; then echo VIDEO_STORAGE_ALREADY_MOUNTED >&2; exit 1; fi
avail="$(df -B1 --output=avail /var/lib | tail -n 1 | tr -d ' ')"
[[ "$avail" =~ ^[0-9]+$ && "$avail" -ge 536870912 ]]
# Confirm the deployed journal is idle through the existing read-only status endpoint.
release="$(systemctl --user show "$svc" -p WorkingDirectory --value)"
[[ "$(git -C "$release" rev-parse HEAD)" == 9fcfe1a11d1d89feeeba820134f79d5d7d52d512 ]]
/usr/bin/node --experimental-strip-types --input-type=module - "$release" <<'JS'
import {pathToFileURL} from 'node:url';
const {requestInstalledVideoStatusCandidate}=await import(pathToFileURL(process.argv[2]+'/src/runtime/video-status-transport.ts').href);
const r=await requestInstalledVideoStatusCandidate();
if(r.state!=='idle'||r.ingestionEnabled||r.publicationEnabled)process.exit(1);
JS
echo VIDEO_STORAGE_PREFLIGHT_OK
if [[ "$mode" == preflight-only ]]; then echo NO_STORAGE_CHANGE; exit 0; fi
stage=create-volume
changed=1
sudo mkdir -m 0711 "$storage"
sudo fallocate -l 201326592 "$image"
sudo chmod 0600 "$image"
[[ "$(sudo stat -c '%u:%a:%s:%F' "$image")" == '0:600:201326592:regular file' ]]
blocks="$(sudo stat -c %b "$image")"
(( blocks * 512 >= 201326592 ))
sudo mkfs.ext4 -q -F -b 4096 -N 1024 -J size=8 -m 0 \
  -E nodiscard,lazy_itable_init=0,lazy_journal_init=0 "$image"
blocks="$(sudo stat -c %b "$image")"
(( blocks * 512 >= 201326592 ))
# Outside the volume, root controls the lock directory; the dedicated UID may
# lock the existing file but cannot replace its pathname.
sudo install -d -m 0711 "$storage/locks"
sudo install -m 0600 -o "$account" -g "$account" /dev/null "$storage/locks/broker.lock"
# Parent directories are root-owned and traverse-only; the image stays root:root 0600.
[[ "$(sudo stat -c '%u:%a' "$storage")" == 0:711 ]]
[[ "$(sudo stat -c '%u:%a' "$storage/locks")" == 0:711 ]]
[[ "$(sudo stat -c '%u:%a:%h' "$storage/locks/broker.lock")" == "$uid:600:1" ]]
sudo -u "$account" -- /usr/bin/flock -n -E 75 "$storage/locks/broker.lock" /usr/bin/true
if sudo -u "$account" -- test -r "$image"; then exit 1; fi
if sudo -u "$account" -- test -w "$storage/locks"; then exit 1; fi
echo VIDEO_STORAGE_LOCK_BOUNDARY_OK
stage=mount-unit
scratch="$(mktemp -d)"
cat > "$scratch/mount.conf" <<EOF
[Unit]
Description=Private SMM bounded video input storage

[Mount]
What=$image
Where=$input
Type=ext4
Options=loop,nodev,nosuid,noexec,nodiscard,nofail
TimeoutSec=30s

[Install]
WantedBy=local-fs.target
EOF
# The underlying empty directory is deliberately unusable to the broker if
# the filesystem is absent; the future writer additionally checks mount ID.
[[ -z "$(sudo find "$input" -mindepth 1 -maxdepth 1 -print -quit)" ]]
sudo chown root:root "$input"
sudo chmod 0000 "$input"
sudo install -m 0644 "$scratch/mount.conf" "$unit_path"
sudo systemctl daemon-reload
sudo systemctl start "$unit"
stage=verify-mounted-volume
[[ "$(sudo findmnt -rn -M "$input" -o FSTYPE)" == ext4 ]]
loop="$(sudo findmnt -rn -M "$input" -o SOURCE)"
[[ "$loop" =~ ^/dev/loop[0-9]+$ ]]
[[ "$(sudo losetup -n -O BACK-FILE "$loop")" == "$image" ]]
options=",$(sudo findmnt -rn -M "$input" -o OPTIONS),"
for opt in rw nodev nosuid noexec; do [[ "$options" == *",$opt,"* ]]; done
sudo rmdir "$input/lost+found"
sudo chown "$account:$account" "$input"
sudo chmod 0700 "$input"
[[ "$(sudo stat -c '%u:%g:%a:%F' "$input")" == "$uid:$gid:700:directory" ]]
available="$(sudo -u "$account" -- df -B1 --output=avail "$input" | tail -n 1 | tr -d ' ')"
[[ "$available" =~ ^[0-9]+$ && "$available" -gt 178257920 && "$available" -le 201326592 ]]
echo "VIDEO_STORAGE_AVAILABLE_BYTES=$available"
[[ -z "$(sudo find "$input" -mindepth 1 -maxdepth 1 -print -quit)" ]]
# Exercise unmounted fail-closed permissions and remount the same filesystem.
stage=remount-rehearsal
sudo systemctl stop "$unit"
if sudo mountpoint -q "$input"; then exit 1; fi
[[ "$(sudo stat -c '%u:%a:%F' "$input")" == '0:0:directory' ]]
if sudo -u "$account" -- test -w "$input"; then exit 1; fi
echo VIDEO_STORAGE_UNMOUNTED_WRITE_DENIED
sudo systemctl start "$unit"
[[ "$(sudo findmnt -rn -M "$input" -o FSTYPE)" == ext4 ]]
loop="$(sudo findmnt -rn -M "$input" -o SOURCE)"
[[ "$loop" =~ ^/dev/loop[0-9]+$ ]]
[[ "$(sudo losetup -n -O BACK-FILE "$loop")" == "$image" ]]
options=",$(sudo findmnt -rn -M "$input" -o OPTIONS),"
for opt in rw nodev nosuid noexec; do [[ "$options" == *",$opt,"* ]]; done
[[ "$(sudo stat -c '%u:%g:%a:%F' "$input")" == "$uid:$gid:700:directory" ]]
[[ -z "$(sudo find "$input" -mindepth 1 -maxdepth 1 -print -quit)" ]]
stage=verify-production
[[ "$(systemctl --user show "$svc" -p MainPID --value)" == "$pid" ]]
[[ "$(systemctl is-active smm-video-status.socket)" == active ]]
[[ "$(systemctl is-active smm-video-decoder.socket || true)" == inactive ]]
[[ "$(sudo sha256sum "$state/video-jobs.sqlite" | cut -d' ' -f1)" == "$db_before" ]]
# Record the exact installer; enable only this storage mount, never the decoder.
stage=persist-storage
printf '%s\n' "$rev" | sudo tee "$storage/revision" >/dev/null
sudo chmod 0444 "$storage/revision"
sudo systemctl enable "$unit"
[[ "$(systemctl is-enabled "$unit")" == enabled ]]
[[ "$(systemctl is-active "$unit")" == active ]]
complete=1
echo VIDEO_STORAGE_PERSISTENT_MOUNT_ACTIVE
echo VIDEO_STORAGE_PRODUCTION_JOURNAL_UNCHANGED
echo NO_GATEWAY_CHANGE
echo NO_INTAKE_ACTIVATION
echo NO_REAL_VIDEO_TRANSFER
echo NO_PUBLICATION
