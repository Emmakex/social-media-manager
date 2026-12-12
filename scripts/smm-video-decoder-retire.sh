#!/usr/bin/env bash
# Copyright (c) 2026 Eduardo Yauri. All rights reserved.
# Remove only an unused, disabled decoder stage from its exact pinned checkout.
set -Eeuo pipefail
umask 077
export SYSTEMD_PAGER=cat
export LC_ALL=C
[[ "$(id -u)" != 0 && "$#" == 1 && "$1" == retire-unused-stage ]]
repo="$(git rev-parse --show-toplevel)"
rev="$(git -C "$repo" rev-parse HEAD)"
account=smm-video-broker
base=/opt/smm-video-decoder
state=/var/lib/smm-video-broker
socket=smm-video-decoder.socket
unit=smm-video-decoder@.service
units=/etc/systemd/system
lock=/run/lock/smm-video-decoder-provision
sudo -v
sudo mkdir -m 0700 "$lock"
trap 'sudo rmdir "$lock"' EXIT
[[ "$(sudo stat -c '%u:%a:%F' "$base")" == '0:755:directory' ]]
[[ "$(sudo stat -c '%u:%a:%F' "$base/revision")" == '0:444:regular file' ]]
[[ "$(sudo cat "$base/revision")" == "$rev" ]]
[[ "$(systemctl is-enabled "$socket" || true)" == disabled ]]
[[ "$(systemctl is-active "$socket" || true)" == inactive ]]
[[ -z "$(sudo systemctl list-units --plain --no-legend --state=active,activating,deactivating "$socket" 'smm-video-decoder@*.service')" ]]
sudo test ! -e /run/smm-video-decoder.sock
sudo test ! -L /run/smm-video-decoder.sock
for p in "$socket" "$unit"; do
  [[ "$(sudo stat -c '%u:%a:%F' "$units/$p")" == '0:644:regular file' ]]
  git -C "$repo" show "$rev:deploy/video/$p" | sudo cmp -s - "$units/$p"
done
uid="$(id -u "$account")"
[[ "$uid" != 0 && "$uid" != 65534 && "$uid" != "$(id -u)" ]]
[[ "$(id -Gn "$account")" == "$account" ]]
[[ "$(getent passwd "$account" | cut -d: -f6-7)" == /nonexistent:/usr/sbin/nologin ]]
[[ "$(sudo stat -c '%u:%a:%F' "$state")" == "$uid:700:directory" ]]
[[ "$(sudo stat -c '%u:%a:%F' "$state/input")" == "$uid:700:directory" ]]
[[ "$(sudo find "$state" -mindepth 1 -maxdepth 1 -printf '%f\n')" == input ]]
[[ -z "$(sudo find "$state/input" -mindepth 1 -maxdepth 1 -print -quit)" ]]
if sudo pgrep -u "$uid" >/dev/null; then echo VIDEO_RETIRE_ACCOUNT_BUSY >&2; exit 1; else [[ "$?" == 1 ]]; fi
mounts="$(sudo findmnt -rn -o TARGET)"
if awk -v a="$base" -v b="$state" '$0==a||$0==b||index($0,a"/")==1||index($0,b"/")==1{found=1} END{exit !found}' <<< "$mounts"; then
  echo VIDEO_RETIRE_MOUNT_BUSY >&2; exit 1
fi
# rmdir, never recursive deletion of broker state. Any unexpected content blocks.
sudo rmdir "$state/input" "$state"
sudo rm -- "$units/$socket" "$units/$unit"
sudo systemctl daemon-reload
sudo rm -rf -- "$base"
sudo userdel "$account"
if getent group "$account" >/dev/null; then sudo groupdel "$account"; fi
echo VIDEO_UNUSED_STAGE_RETIRED
echo NO_GATEWAY_CHANGE
echo NO_REAL_VIDEO_TRANSFER
echo NO_PUBLICATION
