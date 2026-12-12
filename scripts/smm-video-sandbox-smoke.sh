#!/usr/bin/env bash
# Copyright (c) 2026 Eduardo Yauri. All rights reserved.
# Synthetic one-shot only. No installation, gateway changes or real assets.
set -Eeuo pipefail
umask 077
export SYSTEMD_PAGER=cat
[[ "$(id -u)" != 0 ]]
repo="$(git rev-parse --show-toplevel)"
rev="$(git -C "$repo" rev-parse HEAD)"
[[ "$rev" =~ ^[0-9a-f]{40}$ ]]
for bin in /usr/bin/node /usr/bin/ffmpeg /usr/bin/ffprobe /usr/bin/systemd-run; do
  [[ -x "$bin" && "$(readlink -f "$bin")" == /usr/bin/* ]]
done
[[ "$(readlink -f /lib)" == /usr/lib ]]
# The host programs are trusted package binaries. Verify their dependency closure
# with a clean environment before reusing only the loader index in the chroot.
for bin in /usr/bin/node /usr/bin/ffprobe /usr/bin/ffmpeg; do
  deps="$(env -i PATH=/usr/bin:/bin LC_ALL=C /usr/bin/ldd "$bin")"
  if grep -q 'not found' <<< "$deps"; then
    echo "VIDEO_HOST_DEPENDENCY_MISSING=$(basename "$bin")" >&2
    exit 1
  fi
  while IFS= read -r lib; do
    real="$(readlink -f -- "$lib")"
    case "$real" in
      /usr/lib/*|/usr/lib64/*) ;;
      *) echo VIDEO_HOST_DEPENDENCY_OUTSIDE_REVIEWED_ROOT >&2; exit 1 ;;
    esac
    [[ -f "$real" ]]
  done < <(awk '{if ($2=="=>" && $3 ~ /^\//) print $3; else if ($1 ~ /^\//) print $1}' <<< "$deps")
done
[[ -f /etc/ld.so.cache && ! -L /etc/ld.so.cache ]]
[[ "$(stat -c %u /etc/ld.so.cache)" == 0 ]]
cache_mode="$(stat -c %a /etc/ld.so.cache)"
(( (8#$cache_mode & 022) == 0 ))
echo VIDEO_HOST_DEPENDENCY_PREFLIGHT_OK
sudo -v
scratch="$(mktemp -d)"
lab=""
unit=""
cleanup() {
  local rc=$?
  trap - EXIT
  if [[ -n "$unit" ]]; then
    sudo systemctl stop "$unit.service" >/dev/null 2>&1 || true
    if sudo systemctl is-active --quiet "$unit.service"; then
      echo VIDEO_SANDBOX_CLEANUP_BLOCKED >&2
      exit 1
    fi
  fi
  if [[ -n "$lab" ]]; then
    [[ "$lab" == /var/tmp/smm-video-sandbox.* ]]
    sudo rm -rf -- "$lab"
  fi
  rm -rf -- "$scratch"
  exit "$rc"
}
trap cleanup EXIT
files=(
  src/runtime/video-sandbox-smoke.ts
  src/runtime/video-validation-candidate.ts
  src/providers/chatgpt-video-stage.ts
  src/providers/linkedin-rest-video-contract.ts
)
for p in "${files[@]}"; do
  mkdir -p "$scratch/$(dirname "$p")"
  git -C "$repo" show "$rev:$p" > "$scratch/$p"
done
printf '%s\n' '{"type":"module"}' > "$scratch/package.json"
/usr/bin/ffmpeg -nostdin -v error \
  -f lavfi -i color=c=black:s=128x192:r=24 \
  -f lavfi -i sine=frequency=440:sample_rate=48000 \
  -t 2 -c:v libx264 -threads 2 -pix_fmt yuv420p \
  -c:a aac -ac 2 -movflags +faststart "$scratch/source.mp4"
bytes="$(stat -c %s "$scratch/source.mp4")"
sha="$(sha256sum "$scratch/source.mp4" | cut -d' ' -f1)"
lab="$(sudo mktemp -d /var/tmp/smm-video-sandbox.XXXXXXXX)"
root="$lab/root"
unit="smm-video-smoke-${lab##*.}"
sudo install -d -m 0755 "$root" "$root/app" "$root/input" \
  "$root/usr/bin" "$root/usr/lib" "$root/dev" "$root/proc" \
  "$root/sys" "$root/tmp" "$root/etc" "$root/run" "$root/home" "$root/root"
binds='/usr/bin:/usr/bin /usr/lib:/usr/lib'
for name in lib lib64; do
  if [[ -L "/$name" ]]; then
    target="$(readlink "/$name")"
    case "$target" in
      usr/lib|/usr/lib|usr/lib64|/usr/lib64) ;;
      *) echo UNSUPPORTED_LIBRARY_LAYOUT >&2; exit 1 ;;
    esac
    sudo ln -s "$target" "$root/$name"
  elif [[ -e "/$name" ]]; then
    echo UNSUPPORTED_LIBRARY_LAYOUT >&2; exit 1
  fi
done
if [[ -d /usr/lib64 ]]; then
  sudo install -d -m 0755 "$root/usr/lib64"
  binds="$binds /usr/lib64:/usr/lib64"
fi
for p in "${files[@]}"; do
  sudo install -D -m 0444 "$scratch/$p" "$root/app/$p"
done
sudo install -m 0444 "$scratch/package.json" "$root/app/package.json"
# Ubuntu BLAS/LAPACK alternatives may resolve through the loader cache rather
# than default multiarch directories. Copy only this root-owned binary index,
# never /etc/ld.so.conf, /etc/alternatives or the host /etc directory.
sudo install -o root -g root -m 0444 /etc/ld.so.cache "$root/etc/ld.so.cache"
sudo cmp -s /etc/ld.so.cache "$root/etc/ld.so.cache"
echo VIDEO_PRIVATE_LOADER_CACHE_READY
sudo install -m 0444 "$scratch/source.mp4" "$root/input/source.mp4"
echo "REVISION=$rev"
echo VIDEO_SYNTHETIC_FIXTURE_READY
# Only read-only OS binary/library trees and the fixed synthetic input are visible.
# No production paths, host home, host /etc, credentials, or network are bound.
# The private loader index is a copied data file, not a host configuration mount.
sudo systemd-run --quiet --wait --pipe --collect --unit="$unit" \
  -p Type=exec \
  -p "RootDirectory=$root" \
  -p "BindReadOnlyPaths=$binds" \
  -p WorkingDirectory=/app \
  -p MountAPIVFS=yes \
  -p DynamicUser=yes \
  -p PrivateNetwork=yes \
  -p RestrictAddressFamilies=AF_UNIX \
  -p PrivateDevices=yes \
  -p PrivateTmp=yes \
  -p ProtectSystem=strict \
  -p ProtectHome=yes \
  -p NoNewPrivileges=yes \
  -p CapabilityBoundingSet= \
  -p AmbientCapabilities= \
  -p RestrictSUIDSGID=yes \
  -p RestrictNamespaces=yes \
  -p LockPersonality=yes \
  -p ProtectKernelTunables=yes \
  -p ProtectKernelModules=yes \
  -p ProtectControlGroups=yes \
  -p SystemCallArchitectures=native \
  -p MemoryMax=768M \
  -p MemorySwapMax=0 \
  -p CPUQuota=200% \
  -p TasksMax=64 \
  -p LimitCORE=0 \
  -p LimitFSIZE=0 \
  -p RuntimeMaxSec=340s \
  -p TimeoutStopSec=5s \
  -p KillMode=control-group \
  -E LANG=C -E LC_ALL=C \
  /usr/bin/node --experimental-strip-types \
  /app/src/runtime/video-sandbox-smoke.ts "$bytes" "$sha"
test "$(sudo sha256sum "$root/input/source.mp4" | cut -d' ' -f1)" = "$sha"
echo VIDEO_SANDBOX_HOST_DIGEST_OK
echo NO_GATEWAY_CHANGE
echo NO_REAL_VIDEO_TRANSFER
echo NO_PUBLICATION
