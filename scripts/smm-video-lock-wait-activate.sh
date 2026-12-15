#!/usr/bin/env bash
# Apply only the bounded local flock wait to preview and cleanup.
# No gateway restart, upload retry, deletion, or provider request.
set -Eeuo pipefail
umask 077
export LC_ALL=C SYSTEMD_PAGER=cat
[[ "$(id -un)" == ubuntu && "$(hostname -s)" == kairoseth-devops-01 && "$#" == 0 ]]
exec 9>"$HOME/.smm-video-routine-stage.lock"
flock -n 9
svc=smm-public-connection.service
target=/opt/smm-video-routine-499af2c3ed68cabc357887f10b0cbc4ca44f55f3
lock=/var/lib/smm-video-capacity/locks/broker.lock
pid=$(systemctl --user show "$svc" -p MainPID --value)
[[ "$pid" =~ ^[1-9][0-9]*$ ]]
node=$(readlink -f "/proc/$pid/exe")
release=$(readlink -f "/proc/$pid/cwd")
[[ "$(git -C "$release" rev-parse HEAD)" == 499af2c3ed68cabc357887f10b0cbc4ca44f55f3 ]]
systemctl --user is-active --quiet "$svc"
systemctl is-active --quiet smm-video-auto-dispatch.timer
sudo -v
work=$(mktemp -d "$HOME/smm-video-lock-wait.XXXXXXXX")
units=(smm-video-preview smm-video-cleanup)
paths=(/opt/smm-video-preview/src/runtime/video-preview-service.ts "$target/src/runtime/video-cleanup-service.ts")
created=()
success=0
finish(){
  local rc=$?
  trap - EXIT
  if [[ "$success" != 1 ]]; then
    for name in "${created[@]}"; do
      dest="/etc/systemd/system/$name@.service.d/90-smm-bounded-lock.conf"
      if sudo cmp -s "$work/$name.conf" "$dest"; then sudo rm -- "$dest"; sudo rmdir -- "$(dirname "$dest")"; else echo "ROLLBACK_CONFLICT=$dest" >&2; fi
    done
    if (("${#created[@]}")); then sudo systemctl daemon-reload; fi
  fi
  echo "LOCK_WAIT_STATE=$work"
  exit "$rc"
}
trap finish EXIT
for i in 0 1; do
  name="${units[i]}"
  file="${paths[i]}"
  instance="$name@lock-preflight.service"
  old="/usr/bin/flock -n -E 75 $lock /usr/bin/node --experimental-strip-types $file"
  [[ -f "$file" ]]
  systemctl is-active --quiet "$name.socket"
  [[ "$(systemctl show "$instance" -p FragmentPath --value)" == "/etc/systemd/system/$name@.service" ]]
  [[ -z "$(systemctl show "$instance" -p DropInPaths --value)" ]]
  [[ "$(systemctl show "$instance" -p ExecStart --value)" == *"argv[]=$old ;"* ]]
  [[ "$(sudo stat -c '%u:%a:%h:%f' "/etc/systemd/system/$name@.service")" == 0:644:1:81a4 ]]
  dir="/etc/systemd/system/$name@.service.d"
  [[ ! -e "$dir" && ! -L "$dir" ]]
  printf '[Service]\nExecStart=\nExecStart=%s\n' "${old/ -n / -w 3 }" > "$work/$name.conf"
done
for name in "${units[@]}"; do
  dir="/etc/systemd/system/$name@.service.d"
  sudo mkdir -m 0755 "$dir"
  sudo install -o root -g root -m 0644 "$work/$name.conf" "$dir/90-smm-bounded-lock.conf"
  created+=("$name")
done
sudo systemctl daemon-reload
for i in 0 1; do
  name="${units[i]}"
  file="${paths[i]}"
  instance="$name@lock-preflight.service"
  expected="/usr/bin/flock -w 3 -E 75 $lock /usr/bin/node --experimental-strip-types $file"
  [[ "$(systemctl show "$instance" -p ExecStart --value)" == *"argv[]=$expected ;"* ]]
  [[ "$(systemctl show "$instance" -p DropInPaths --value)" == "/etc/systemd/system/$name@.service.d/90-smm-bounded-lock.conf" ]]
done
[[ "$(systemctl --user show "$svc" -p MainPID --value)" == "$pid" ]]
# Exercise repeated exact local reads over several decoder timer intervals.
# Only the fixed authorized source is read, never passed to LinkedIn.
cd "$release"
"$node" --experimental-strip-types --input-type=module <<'JS'
import {requestInstalledVideoPreviewCandidate as read} from './src/runtime/video-preview-transport-candidate.ts';
import {setTimeout as delay} from 'node:timers/promises';
const d=Object.freeze({sha256:'ea14b4a6904191e7ba73a25cf1145458c427d56157c3232f00fb7bad90a3b076',byteLength:15953474});
for(let i=0;i<8;i++){
  const b=await read(d,0,15,AbortSignal.timeout(12000));
  if(b.length!==16)throw Error('short preview');
  console.log('LOCAL_READ_OK='+String(i+1));
  if(i<7)await delay(1000);
}
JS
success=1
echo VIDEO_BOUNDED_LOCK_WAIT_ACTIVE
echo GATEWAY_UNCHANGED
echo NO_UPLOAD_RETRY
echo NO_PROVIDER_REQUEST
echo NO_PUBLICATION
