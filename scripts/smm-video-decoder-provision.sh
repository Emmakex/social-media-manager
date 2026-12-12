#!/usr/bin/env bash
# Copyright (c) 2026 Eduardo Yauri. All rights reserved.
# Fresh stage only, with one synthetic smoke and disabled socket on completion.
# No production gateway changes, no real asset, no activation at boot.
set -Eeuo pipefail
umask 077
export SYSTEMD_PAGER=cat
export LC_ALL=C
# Accept only a complete denial for this exact user and host. A root query
# using sudo -l -U can return zero when the target has no privileges.
video_policy_denied(){
  local rc="$1" output="$2" host="$3"
  [[ "$rc" == 0 || "$rc" == 1 ]] || return 1
  [[ "$host" =~ ^[a-zA-Z0-9_.-]+$ ]] || return 1
  [[ "$output" == "User smm-video-broker is not allowed to run sudo on $host." ]]
}
if [[ "$#" == 1 && "$1" == policy-selftest ]]; then
  host=fixture-host
  denied="User smm-video-broker is not allowed to run sudo on $host."
  video_policy_denied 0 "$denied" "$host"
  video_policy_denied 1 "$denied" "$host"
  reject(){
    if video_policy_denied "$@"; then echo VIDEO_POLICY_SELFTEST_FAILED >&2; exit 1; fi
  }
  reject 0 'User smm-video-broker may run the following commands: (ALL) ALL' "$host"
  reject 0 "$denied"[[ "$(id -u)" != 0 && "$#" == 1 && "$1" == stage ]]
repo="$(git rev-parse --show-toplevel)"
rev="$(git -C "$repo" rev-parse HEAD)"
[[ "$rev" =~ ^[0-9a-f]{40}$ ]]
account=smm-video-broker
base=/opt/smm-video-decoder
state=/var/lib/smm-video-broker
root="$base/root"
socket=smm-video-decoder.socket
unit=smm-video-decoder@.service
units=/etc/systemd/system
lock=/run/lock/smm-video-decoder-provision
sudo -v
sudo mkdir -m 0700 "$lock"
scratch=""
made_account=0
made_base=0
made_state=0
made_socket=0
made_unit=0
started=0
success=0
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
cleanup(){
  local rc=$?
  trap - EXIT
  if [[ "$started" == 1 ]]; then
    if ! stop_decoder; then
      echo VIDEO_PROVISION_ROLLBACK_BLOCKED >&2
      echo "Retain $base and $state; verify decoder stopped before cleanup." >&2
      exit 1
    fi
  fi
  if [[ "$success" != 1 ]]; then
    if [[ "$made_socket" == 1 ]]; then sudo rm -f -- "$units/$socket"; fi
    if [[ "$made_unit" == 1 ]]; then sudo rm -f -- "$units/$unit"; fi
    if [[ "$made_socket" == 1 || "$made_unit" == 1 ]]; then sudo systemctl daemon-reload; fi
    # Fresh paths created by this invocation only. Input can only be synthetic.
    if [[ "$made_state" == 1 ]]; then sudo rm -rf -- "$state"; fi
    if [[ "$made_base" == 1 ]]; then sudo rm -rf -- "$base"; fi
    if [[ "$made_account" == 1 ]]; then
      sudo userdel "$account"
      if getent group "$account" >/dev/null; then sudo groupdel "$account"; fi
    fi
    echo VIDEO_PROVISION_ROLLED_BACK >&2
  fi
  if [[ -n "$scratch" ]]; then rm -rf -- "$scratch"; fi
  sudo rmdir "$lock"
  exit "$rc"
}
trap cleanup EXIT
for p in "$base" "$state" "$units/$socket" "$units/$unit" "/run/$socket" /run/smm-video-decoder.sock \
  "/run/systemd/system/$socket" "/run/systemd/system/$unit" "$units/sockets.target.wants/$socket" \
  "$units/$socket.d" "$units/$unit.d"; do
  sudo test ! -e "$p"
  sudo test ! -L "$p"
done
if getent passwd "$account" >/dev/null || getent group "$account" >/dev/null; then
  echo VIDEO_EXISTING_ACCOUNT_OR_GROUP >&2
  exit 1
fi
[[ "$(systemctl show "$socket" -p LoadState --value || true)" == not-found ]]
# Templates need not expose LoadState until instantiated. Reject any installed copy.
if systemctl cat "$unit" >/dev/null 2>&1; then echo VIDEO_EXISTING_TEMPLATE >&2; exit 1; fi
for dir in /usr/lib/systemd/system /lib/systemd/system /usr/local/lib/systemd/system /etc/systemd/system /run/systemd/system; do
  for p in "$dir/$unit" "$dir/$unit.d" "$dir/$socket" "$dir/$socket.d"; do
    sudo test ! -e "$p"; sudo test ! -L "$p"
  done
done
echo VIDEO_PROVISION_FRESH_PREFLIGHT_OK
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

scratch="$(mktemp -d)"
files=(
  src/runtime/video-decoder-stdio.ts
  src/runtime/video-worker-contract.ts
  src/runtime/video-validation-candidate.ts
  src/providers/chatgpt-video-stage.ts
  src/providers/linkedin-rest-video-contract.ts
)
client_files=(
  src/runtime/video-decoder-provision-smoke.ts
  src/runtime/video-worker-socket.ts
  src/runtime/video-worker-contract.ts
  src/providers/chatgpt-video-stage.ts
  src/providers/linkedin-rest-video-contract.ts
)
for p in "${files[@]}" "${client_files[@]}" deploy/video/smm-video-decoder.socket deploy/video/smm-video-decoder@.service; do
  mkdir -p "$scratch/$(dirname "$p")"
  git -C "$repo" show "$rev:$p" > "$scratch/$p"
done
printf '%s\n' '{"type":"module"}' > "$scratch/package.json"
sudo useradd --system --user-group --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin "$account"
made_account=1
sudo passwd -l "$account" >/dev/null
[[ "$(id -Gn "$account")" == "$account" ]]
uid="$(id -u "$account")"
[[ "$uid" != 0 && "$uid" != 65534 && "$uid" != "$(id -u)" ]]
[[ "$(getent passwd "$account" | cut -d: -f6-7)" == /nonexistent:/usr/sbin/nologin ]]
[[ "$(sudo passwd -S "$account" | awk '{print $2}')" == L ]]
# Query the actual policy as root with a clean environment. A successful
# listing command is not evidence that the target has sudo privileges.
sudo -n /usr/sbin/visudo -c >/dev/null
policy_rc=0
policy="$(sudo -n /usr/bin/env -i PATH=/usr/sbin:/usr/bin:/sbin:/bin LC_ALL=C \
  /usr/bin/sudo -n -ll -U "$account" 2>&1)" || policy_rc=$?
printf 'VIDEO_ACCOUNT_SUDO_POLICY_RC=%s\n' "$policy_rc"
host="$(/usr/bin/hostname -s)"
full_host="$(/usr/bin/hostname)"
if video_policy_denied "$policy_rc" "$policy" "$host" ||
   video_policy_denied "$policy_rc" "$policy" "$full_host"; then
  echo VIDEO_ACCOUNT_NO_SUDO_VERIFIED
else
  # Only the classification is logged. Never disclose actual policy arguments.
  if [[ "$policy_rc" == 0 ]]; then
    echo VIDEO_ACCOUNT_SUDO_POLICY_LISTED_OR_UNVERIFIED >&2
  else
    echo VIDEO_ACCOUNT_SUDO_POLICY_UNVERIFIED >&2
  fi
  exit 1
fi
echo VIDEO_DEDICATED_ACCOUNT_READY
sudo mkdir -m 0755 "$base"
made_base=1
sudo mkdir -m 0700 "$state"
made_state=1
sudo install -d -m 0700 -o "$account" -g "$account" "$state/input"
sudo install -d -m 0755 "$root" "$root/app" "$root/input" "$root/usr/bin" "$root/usr/lib" "$root/dev" "$root/proc" "$root/sys" "$root/tmp" "$root/etc" "$root/run" "$root/home" "$root/root" "$base/client"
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
  sudo cmp -s "$scratch/$p" "$root/app/$p"
done
for p in "${client_files[@]}"; do
  sudo install -D -m 0444 "$scratch/$p" "$base/client/$p"
done
sudo install -m 0444 "$scratch/package.json" "$root/app/package.json"
sudo install -m 0444 "$scratch/package.json" "$base/client/package.json"
sudo install -m 0444 /etc/ld.so.cache "$root/etc/ld.so.cache"
sudo cmp -s /etc/ld.so.cache "$root/etc/ld.so.cache"
touch "$scratch/empty"
sudo install -m 0444 "$scratch/empty" "$root/input/source.mp4"
# Broker can traverse its private state root; no gateway UID membership.
sudo chown "$account:$account" "$state"
sudo install -m 0644 "$scratch/deploy/video/$socket" "$units/$socket"
made_socket=1
sudo install -m 0644 "$scratch/deploy/video/$unit" "$units/$unit"
made_unit=1
/usr/bin/ffmpeg -nostdin -v error -f lavfi -i color=c=black:s=128x192:r=24 \
  -f lavfi -i sine=frequency=440:sample_rate=48000 -t 2 -c:v libx264 -threads 2 \
  -pix_fmt yuv420p -c:a aac -ac 2 -movflags +faststart "$scratch/source.mp4"
bytes="$(stat -c %s "$scratch/source.mp4")"
sha="$(sha256sum "$scratch/source.mp4" | cut -d' ' -f1)"
sudo install -m 0444 "$scratch/source.mp4" "$state/input/source.mp4"
sudo systemd-analyze verify "$units/$socket" "$units/$unit"
sudo systemctl daemon-reload
started=1
sudo systemctl start "$socket"
[[ "$(sudo stat -c '%u:%a' /run/smm-video-decoder.sock)" == "$uid:600" ]]
/usr/bin/node --input-type=module - <<'JS'
import {createConnection} from 'node:net';
const s=createConnection('/run/smm-video-decoder.sock');
const timer=setTimeout(()=>{s.destroy();process.exitCode=1;},3000);
s.once('connect',()=>{clearTimeout(timer);s.destroy();process.exitCode=1;});
s.once('error',e=>{clearTimeout(timer);if(e.code!=='EACCES')process.exitCode=1;else console.log('VIDEO_OPERATOR_UID_DENIED');});
JS
sudo -u "$account" -- /usr/bin/node --experimental-strip-types \
  "$base/client/src/runtime/video-decoder-provision-smoke.ts" "$bytes" "$sha"
[[ "$(sudo sha256sum "$state/input/source.mp4" | cut -d' ' -f1)" == "$sha" ]]
stop_decoder
started=0
sudo rm -- "$state/input/source.mp4"
[[ "$(systemctl is-enabled "$socket" || true)" == disabled ]]
[[ "$(systemctl is-active "$socket" || true)" == inactive ]]
printf '%s\n' "$rev" | sudo tee "$base/revision" >/dev/null
sudo chmod 0444 "$base/revision"
success=1
echo "VIDEO_DECODER_STAGED_REVISION=$rev"
echo VIDEO_DECODER_SOCKET_DISABLED
echo VIDEO_SYNTHETIC_INPUT_REMOVED
echo NO_GATEWAY_CHANGE
echo NO_REAL_VIDEO_TRANSFER
echo NO_PUBLICATION
\nSudoers entry: Commands: ALL' "$host"
  reject 1 'sudo: a password is required' "$host"
  reject 2 "$denied" "$host"
  reject 0 '' "$host"
  reject 0 'User another-user is not allowed to run sudo on fixture-host.' "$host"
  reject 0 "$denied" another-host
  echo VIDEO_SUDO_POLICY_SELFTEST_OK
  exit 0
fi
[[ "$(id -u)" != 0 && "$#" == 1 && "$1" == stage ]]
repo="$(git rev-parse --show-toplevel)"
rev="$(git -C "$repo" rev-parse HEAD)"
[[ "$rev" =~ ^[0-9a-f]{40}$ ]]
account=smm-video-broker
base=/opt/smm-video-decoder
state=/var/lib/smm-video-broker
root="$base/root"
socket=smm-video-decoder.socket
unit=smm-video-decoder@.service
units=/etc/systemd/system
lock=/run/lock/smm-video-decoder-provision
sudo -v
sudo mkdir -m 0700 "$lock"
scratch=""
made_account=0
made_base=0
made_state=0
made_socket=0
made_unit=0
started=0
success=0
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
cleanup(){
  local rc=$?
  trap - EXIT
  if [[ "$started" == 1 ]]; then
    if ! stop_decoder; then
      echo VIDEO_PROVISION_ROLLBACK_BLOCKED >&2
      echo "Retain $base and $state; verify decoder stopped before cleanup." >&2
      exit 1
    fi
  fi
  if [[ "$success" != 1 ]]; then
    if [[ "$made_socket" == 1 ]]; then sudo rm -f -- "$units/$socket"; fi
    if [[ "$made_unit" == 1 ]]; then sudo rm -f -- "$units/$unit"; fi
    if [[ "$made_socket" == 1 || "$made_unit" == 1 ]]; then sudo systemctl daemon-reload; fi
    # Fresh paths created by this invocation only. Input can only be synthetic.
    if [[ "$made_state" == 1 ]]; then sudo rm -rf -- "$state"; fi
    if [[ "$made_base" == 1 ]]; then sudo rm -rf -- "$base"; fi
    if [[ "$made_account" == 1 ]]; then
      sudo userdel "$account"
      if getent group "$account" >/dev/null; then sudo groupdel "$account"; fi
    fi
    echo VIDEO_PROVISION_ROLLED_BACK >&2
  fi
  if [[ -n "$scratch" ]]; then rm -rf -- "$scratch"; fi
  sudo rmdir "$lock"
  exit "$rc"
}
trap cleanup EXIT
for p in "$base" "$state" "$units/$socket" "$units/$unit" "/run/$socket" /run/smm-video-decoder.sock \
  "/run/systemd/system/$socket" "/run/systemd/system/$unit" "$units/sockets.target.wants/$socket" \
  "$units/$socket.d" "$units/$unit.d"; do
  sudo test ! -e "$p"
  sudo test ! -L "$p"
done
if getent passwd "$account" >/dev/null || getent group "$account" >/dev/null; then
  echo VIDEO_EXISTING_ACCOUNT_OR_GROUP >&2
  exit 1
fi
[[ "$(systemctl show "$socket" -p LoadState --value || true)" == not-found ]]
# Templates need not expose LoadState until instantiated. Reject any installed copy.
if systemctl cat "$unit" >/dev/null 2>&1; then echo VIDEO_EXISTING_TEMPLATE >&2; exit 1; fi
for dir in /usr/lib/systemd/system /lib/systemd/system /usr/local/lib/systemd/system /etc/systemd/system /run/systemd/system; do
  for p in "$dir/$unit" "$dir/$unit.d" "$dir/$socket" "$dir/$socket.d"; do
    sudo test ! -e "$p"; sudo test ! -L "$p"
  done
done
echo VIDEO_PROVISION_FRESH_PREFLIGHT_OK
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

scratch="$(mktemp -d)"
files=(
  src/runtime/video-decoder-stdio.ts
  src/runtime/video-worker-contract.ts
  src/runtime/video-validation-candidate.ts
  src/providers/chatgpt-video-stage.ts
  src/providers/linkedin-rest-video-contract.ts
)
client_files=(
  src/runtime/video-decoder-provision-smoke.ts
  src/runtime/video-worker-socket.ts
  src/runtime/video-worker-contract.ts
  src/providers/chatgpt-video-stage.ts
  src/providers/linkedin-rest-video-contract.ts
)
for p in "${files[@]}" "${client_files[@]}" deploy/video/smm-video-decoder.socket deploy/video/smm-video-decoder@.service; do
  mkdir -p "$scratch/$(dirname "$p")"
  git -C "$repo" show "$rev:$p" > "$scratch/$p"
done
printf '%s\n' '{"type":"module"}' > "$scratch/package.json"
sudo useradd --system --user-group --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin "$account"
made_account=1
sudo passwd -l "$account" >/dev/null
[[ "$(id -Gn "$account")" == "$account" ]]
uid="$(id -u "$account")"
[[ "$uid" != 0 && "$uid" != 65534 && "$uid" != "$(id -u)" ]]
[[ "$(getent passwd "$account" | cut -d: -f6-7)" == /nonexistent:/usr/sbin/nologin ]]
[[ "$(sudo passwd -S "$account" | awk '{print $2}')" == L ]]
# Query the actual policy as root with a clean environment. A successful
# listing command is not evidence that the target has sudo privileges.
sudo -n /usr/sbin/visudo -c >/dev/null
policy_rc=0
policy="$(sudo -n /usr/bin/env -i PATH=/usr/sbin:/usr/bin:/sbin:/bin LC_ALL=C \
  /usr/bin/sudo -n -ll -U "$account" 2>&1)" || policy_rc=$?
printf 'VIDEO_ACCOUNT_SUDO_POLICY_RC=%s\n' "$policy_rc"
host="$(/usr/bin/hostname -s)"
full_host="$(/usr/bin/hostname)"
if video_policy_denied "$policy_rc" "$policy" "$host" ||
   video_policy_denied "$policy_rc" "$policy" "$full_host"; then
  echo VIDEO_ACCOUNT_NO_SUDO_VERIFIED
else
  # Only the classification is logged. Never disclose actual policy arguments.
  if [[ "$policy_rc" == 0 ]]; then
    echo VIDEO_ACCOUNT_SUDO_POLICY_LISTED_OR_UNVERIFIED >&2
  else
    echo VIDEO_ACCOUNT_SUDO_POLICY_UNVERIFIED >&2
  fi
  exit 1
fi
echo VIDEO_DEDICATED_ACCOUNT_READY
sudo mkdir -m 0755 "$base"
made_base=1
sudo mkdir -m 0700 "$state"
made_state=1
sudo install -d -m 0700 -o "$account" -g "$account" "$state/input"
sudo install -d -m 0755 "$root" "$root/app" "$root/input" "$root/usr/bin" "$root/usr/lib" "$root/dev" "$root/proc" "$root/sys" "$root/tmp" "$root/etc" "$root/run" "$root/home" "$root/root" "$base/client"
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
  sudo cmp -s "$scratch/$p" "$root/app/$p"
done
for p in "${client_files[@]}"; do
  sudo install -D -m 0444 "$scratch/$p" "$base/client/$p"
done
sudo install -m 0444 "$scratch/package.json" "$root/app/package.json"
sudo install -m 0444 "$scratch/package.json" "$base/client/package.json"
sudo install -m 0444 /etc/ld.so.cache "$root/etc/ld.so.cache"
sudo cmp -s /etc/ld.so.cache "$root/etc/ld.so.cache"
touch "$scratch/empty"
sudo install -m 0444 "$scratch/empty" "$root/input/source.mp4"
# Broker can traverse its private state root; no gateway UID membership.
sudo chown "$account:$account" "$state"
sudo install -m 0644 "$scratch/deploy/video/$socket" "$units/$socket"
made_socket=1
sudo install -m 0644 "$scratch/deploy/video/$unit" "$units/$unit"
made_unit=1
/usr/bin/ffmpeg -nostdin -v error -f lavfi -i color=c=black:s=128x192:r=24 \
  -f lavfi -i sine=frequency=440:sample_rate=48000 -t 2 -c:v libx264 -threads 2 \
  -pix_fmt yuv420p -c:a aac -ac 2 -movflags +faststart "$scratch/source.mp4"
bytes="$(stat -c %s "$scratch/source.mp4")"
sha="$(sha256sum "$scratch/source.mp4" | cut -d' ' -f1)"
sudo install -m 0444 "$scratch/source.mp4" "$state/input/source.mp4"
sudo systemd-analyze verify "$units/$socket" "$units/$unit"
sudo systemctl daemon-reload
started=1
sudo systemctl start "$socket"
[[ "$(sudo stat -c '%u:%a' /run/smm-video-decoder.sock)" == "$uid:600" ]]
/usr/bin/node --input-type=module - <<'JS'
import {createConnection} from 'node:net';
const s=createConnection('/run/smm-video-decoder.sock');
const timer=setTimeout(()=>{s.destroy();process.exitCode=1;},3000);
s.once('connect',()=>{clearTimeout(timer);s.destroy();process.exitCode=1;});
s.once('error',e=>{clearTimeout(timer);if(e.code!=='EACCES')process.exitCode=1;else console.log('VIDEO_OPERATOR_UID_DENIED');});
JS
sudo -u "$account" -- /usr/bin/node --experimental-strip-types \
  "$base/client/src/runtime/video-decoder-provision-smoke.ts" "$bytes" "$sha"
[[ "$(sudo sha256sum "$state/input/source.mp4" | cut -d' ' -f1)" == "$sha" ]]
stop_decoder
started=0
sudo rm -- "$state/input/source.mp4"
[[ "$(systemctl is-enabled "$socket" || true)" == disabled ]]
[[ "$(systemctl is-active "$socket" || true)" == inactive ]]
printf '%s\n' "$rev" | sudo tee "$base/revision" >/dev/null
sudo chmod 0444 "$base/revision"
success=1
echo "VIDEO_DECODER_STAGED_REVISION=$rev"
echo VIDEO_DECODER_SOCKET_DISABLED
echo VIDEO_SYNTHETIC_INPUT_REMOVED
echo NO_GATEWAY_CHANGE
echo NO_REAL_VIDEO_TRANSFER
echo NO_PUBLICATION
