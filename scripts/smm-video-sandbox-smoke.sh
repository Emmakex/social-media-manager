#!/usr/bin/env bash
# Copyright (c) 2026 Eduardo Yauri. All rights reserved.
# Synthetic one-shot only. No installation, gateway changes or real assets.
set -Eeuo pipefail
umask 077
export SYSTEMD_PAGER=cat
[[ "$(id -u)" != 0 ]]
mode="${1:-sandbox}"
[[ "$#" -le 1 && ( "$mode" == sandbox || "$mode" == broker || "$mode" == activation ) ]]
repo="$(git rev-parse --show-toplevel)"
rev="$(git -C "$repo" rev-parse HEAD)"
[[ "$rev" =~ ^[0-9a-f]{40}$ ]]
for bin in /usr/bin/node /usr/bin/ffmpeg /usr/bin/ffprobe /usr/bin/systemd-run; do
  [[ -x "$bin" && "$(readlink -f "$bin")" == /usr/bin/* ]]
done
[[ "$(readlink -f /lib)" == /usr/lib ]]
# The host programs are trusted package binaries. Verify their dependency closure
# with a clean environment. Materialize the exact loader paths as regular files.
declare -A native_files=()
for bin in /usr/bin/node /usr/bin/ffprobe /usr/bin/ffmpeg; do
  deps="$(env -i PATH=/usr/bin:/bin LC_ALL=C /usr/bin/ldd "$bin")"
  if grep -q 'not found' <<< "$deps"; then
    echo "VIDEO_HOST_DEPENDENCY_MISSING=$(basename "$bin")" >&2
    exit 1
  fi
  while IFS= read -r lib; do
    case "$lib" in
      /lib/*|/lib64/*|/usr/lib/*|/usr/lib64/*) ;;
      *) echo VIDEO_LOADER_PATH_OUTSIDE_REVIEWED_ROOT >&2; exit 1 ;;
    esac
    [[ "$lib" =~ ^/[a-zA-Z0-9_./+-]+$ && "$(realpath -ms -- "$lib")" == "$lib" ]]
    real="$(readlink -f -- "$lib")"
    case "$real" in
      /usr/lib/*|/usr/lib64/*) ;;
      *) echo VIDEO_HOST_DEPENDENCY_OUTSIDE_REVIEWED_ROOT >&2; exit 1 ;;
    esac
    [[ -f "$real" && "$(stat -c %u "$real")" == 0 ]]
    lib_mode="$(stat -c %a "$real")"
    (( (8#$lib_mode & 022) == 0 ))
    if [[ -v 'native_files[$lib]' && "${native_files[$lib]}" != "$real" ]]; then
      echo VIDEO_LOADER_PATH_CONFLICT >&2; exit 1
    fi
    native_files["$lib"]="$real"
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
activation=""
cleanup() {
  local rc=$?
  trap - EXIT
  if [[ -n "$activation" ]]; then
    sudo systemctl stop "$activation.socket" "$activation@*.service" >/dev/null 2>&1 || true
    if [[ -n "$(sudo systemctl list-units --plain --no-legend --state=active,activating,deactivating "$activation.socket" "$activation@*.service")" ]]; then
      echo VIDEO_ACTIVATION_CLEANUP_BLOCKED >&2
      exit 1
    fi
    sudo rm -f -- "/run/systemd/system/$activation.socket" "/run/systemd/system/$activation@.service"
    sudo systemctl daemon-reload
    echo VIDEO_ACTIVATION_TEMP_UNITS_REMOVED
  fi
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
  src/runtime/video-systemd-worker-smoke.ts
  src/runtime/video-decoder-stdio.ts
  src/runtime/video-worker-contract.ts
  src/runtime/video-validation-candidate.ts
  src/providers/chatgpt-video-stage.ts
  src/providers/linkedin-rest-video-contract.ts
)
host_files=(
  src/runtime/video-systemd-broker-smoke.ts
  src/runtime/video-socket-activation-smoke.ts
  src/runtime/video-broker-candidate.ts
  src/runtime/video-job-journal.ts
  src/runtime/video-worker-socket.ts
)
for p in "${files[@]}" "${host_files[@]}"; do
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
# No broad library/binary binds and no host symlink chains. A dependency
# such as libblas.so.3 may point through /etc/alternatives on Ubuntu; copying
# the resolved regular file at the loader-reported path removes that dependency.
for bin in /usr/bin/node /usr/bin/ffprobe /usr/bin/ffmpeg; do
  real="$(readlink -f -- "$bin")"
  [[ -f "$real" && "$(stat -c %u "$real")" == 0 ]]
  bin_mode="$(stat -c %a "$real")"
  (( (8#$bin_mode & 022) == 0 ))
  sudo install -D -o root -g root -m 0555 "$real" "$root$bin"
  sudo cmp -s "$real" "$root$bin"
done
for lib in "${!native_files[@]}"; do
  real="${native_files[$lib]}"
  sudo install -D -o root -g root -m 0555 "$real" "$root$lib"
  sudo cmp -s "$real" "$root$lib"
done
echo "VIDEO_PRIVATE_NATIVE_FILES_READY=${#native_files[@]}"
for p in "${files[@]}"; do
  sudo install -D -m 0444 "$scratch/$p" "$root/app/$p"
done
sudo install -m 0444 "$scratch/package.json" "$root/app/package.json"
# Keep the loader cache for exact paths, now materialized without symlinks.
# Never copy /etc/ld.so.conf, /etc/alternatives or the host /etc directory.
sudo install -o root -g root -m 0444 /etc/ld.so.cache "$root/etc/ld.so.cache"
sudo cmp -s /etc/ld.so.cache "$root/etc/ld.so.cache"
echo VIDEO_PRIVATE_LOADER_CACHE_READY
sudo install -m 0444 "$scratch/source.mp4" "$root/input/source.mp4"
echo "REVISION=$rev"
echo VIDEO_SYNTHETIC_FIXTURE_READY
# Only copied native binaries/libraries and the fixed synthetic input are visible.
# No production paths, host home, host /etc, credentials, or network are bound.
# The private loader index is a copied data file, not a host configuration mount.
sandbox=(/usr/bin/sudo -n /usr/bin/systemd-run --quiet --wait --pipe --collect --unit="$unit" \
  -p Type=exec \
  -p "RootDirectory=$root" \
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
  /usr/bin/node --experimental-strip-types)
if [[ "$mode" == activation ]]; then
  # Temporary synthetic-only units, never installed in /etc or enabled.
  [[ "$(id -u nobody)" == 65534 && "$(id -g nobody)" == 65534 ]]
  candidate="smm-vdecoder-lab-${lab##*.}"
  [[ "$candidate" =~ ^smm-vdecoder-lab-[a-zA-Z0-9]{8}$ ]]
  sock="/run/$candidate.sock"
  for p in "$sock" "/run/systemd/system/$candidate.socket" "/run/systemd/system/$candidate@.service"; do
    sudo test ! -e "$p"
    sudo test ! -L "$p"
  done
  activation="$candidate"
  # Root-owned client code and synthetic input only; no access to operator home.
  sudo chmod 0711 "$lab"
  sudo install -d -m 0755 "$lab/client"
  for p in src/runtime/video-socket-activation-smoke.ts src/runtime/video-worker-contract.ts src/providers/chatgpt-video-stage.ts src/providers/linkedin-rest-video-contract.ts package.json; do
    sudo install -D -m 0444 "$scratch/$p" "$lab/client/$p"
  done
  sudo install -m 0444 "$scratch/source.mp4" "$lab/source.mp4"
  git -C "$repo" show "$rev:deploy/video/smm-video-decoder.socket" |
    sed -e "s|/run/smm-video-decoder.sock|$sock|" \
        -e 's/^SocketUser=.*/SocketUser=nobody/' \
        -e 's/^SocketGroup=.*/SocketGroup=nogroup/' > "$scratch/activation.socket"
  git -C "$repo" show "$rev:deploy/video/smm-video-decoder@.service" |
    sed -e "s|^RootDirectory=.*|RootDirectory=$root|" \
        -e "s|^BindReadOnlyPaths=.*|BindReadOnlyPaths=$lab/source.mp4:/input/source.mp4|" > "$scratch/activation.service"
  sudo install -m 0644 "$scratch/activation.socket" "/run/systemd/system/$activation.socket"
  sudo install -m 0644 "$scratch/activation.service" "/run/systemd/system/$activation@.service"
  sudo systemd-analyze verify "/run/systemd/system/$activation.socket" "/run/systemd/system/$activation@.service"
  sudo systemctl daemon-reload
  sudo systemctl start "$activation.socket"
  sudo systemctl is-active --quiet "$activation.socket"
  [[ "$(sudo stat -c '%u:%a' "$sock")" == 65534:600 ]]
  # The ordinary operator UID must be denied by filesystem access control.
  /usr/bin/node --input-type=module - "$sock" <<'JS'
import {createConnection} from 'node:net';
const s=createConnection(process.argv[2]);
const timer=setTimeout(()=>{s.destroy();process.exitCode=1;},3000);
s.once('connect',()=>{clearTimeout(timer);s.destroy();process.exitCode=1;});
s.once('error',e=>{clearTimeout(timer);if(e.code!=='EACCES')process.exitCode=1;else console.log('VIDEO_SOCKET_OTHER_UID_DENIED');});
JS
  sudo -u nobody -- /usr/bin/node --experimental-strip-types \
    "$lab/client/src/runtime/video-socket-activation-smoke.ts" "$sock" "$bytes" "$sha"
  test "$(sudo sha256sum "$lab/source.mp4" | cut -d' ' -f1)" = "$sha"
  echo VIDEO_SOCKET_ACTIVATION_HOST_DIGEST_OK
elif [[ "$mode" == broker ]]; then
  /usr/bin/node --experimental-strip-types "$scratch/src/runtime/video-systemd-broker-smoke.ts" \
    "$scratch" "$bytes" "$sha" "${sandbox[@]}" /app/src/runtime/video-systemd-worker-smoke.ts
else
  "${sandbox[@]}" /app/src/runtime/video-sandbox-smoke.ts "$bytes" "$sha"
fi
test "$(sudo sha256sum "$root/input/source.mp4" | cut -d' ' -f1)" = "$sha"
echo VIDEO_SANDBOX_HOST_DIGEST_OK
echo NO_GATEWAY_CHANGE
echo NO_REAL_VIDEO_TRANSFER
echo NO_PUBLICATION
