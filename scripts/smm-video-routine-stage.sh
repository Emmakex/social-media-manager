#!/usr/bin/env bash
# Copyright (c) 2026 Eduardo Yauri. All rights reserved.
# Stage CI-certified code and disabled units only; no live activation.
set -Eeuo pipefail
umask 077
export LC_ALL=C SYSTEMD_PAGER=cat
rev=499af2c3ed68cabc357887f10b0cbc4ca44f55f3
ci=49543140357
baseline=107af141700bcbf3c6ff7e403131cb1ac9fd0d45
svc=smm-public-connection.service
root=/var/lib/smm-video-broker
target=/opt/smm-video-routine-$rev
config="$HOME/.smm-public-connection"
provision=/run/lock/smm-video-decoder-provision
stage=identity
[[ "$(id -un)" == ubuntu && "$(hostname -s)" == kairoseth-devops-01 && "$#" == 0 ]]
repo=$(git rev-parse --show-toplevel)
git -C "$repo" cat-file -e "$rev^{commit}"
git -C "$repo" merge-base --is-ancestor "$baseline" "$rev"
sudo -v
exec 9>"$HOME/.smm-video-routine-stage.lock"
flock -n 9
units=(smm-video-delegated-intake.socket smm-video-delegated-intake@.service smm-video-cleanup.socket smm-video-cleanup@.service smm-video-auto-dispatch.service smm-video-auto-dispatch.timer)
state=""
made_root=0
made_units=()
locked=0
success=0
cleanup(){
  local rc=$?
  trap - EXIT
  if [[ "$success" != 1 ]]; then
    echo "VIDEO_ROUTINE_STAGE_FAILED_AT=$stage RC=$rc" >&2
    for u in "${made_units[@]}"; do
      if sudo cmp -s "$state/units/$u" "/etc/systemd/system/$u"; then
        sudo rm -- "/etc/systemd/system/$u" || exit 1
      else
        echo VIDEO_ROUTINE_MANUAL_RECOVERY_REQUIRED >&2; exit 1
      fi
    done
    if ((${#made_units[@]})); then sudo systemctl daemon-reload || exit 1; fi
    if [[ "$made_root" == 1 ]]; then sudo rm -rf -- "$target" || exit 1; fi
    if [[ -n "$state" ]]; then echo "FAILED_STAGE_STATE=$state"; fi
  fi
  if [[ "$locked" == 1 ]]; then sudo rmdir "$provision" || exit 1; fi
  exit "$rc"
}
trap cleanup EXIT
stage=baseline
systemctl --user is-active --quiet "$svc"
pid=$(systemctl --user show "$svc" -p MainPID --value)
base=$(systemctl --user show "$svc" -p WorkingDirectory --value)
[[ "$pid" =~ ^[1-9][0-9]*$ && "$base" == "$HOME/"* && "$(readlink -f "/proc/$pid/cwd")" == "$base" ]]
[[ "$(git -C "$base" rev-parse HEAD)" == "$baseline" ]]
git -C "$base" diff --quiet HEAD -- src package.json package-lock.json
[[ -z "$(git -C "$base" ls-files --others --exclude-standard -- src)" ]]
mapfile -d '' -t argv < "/proc/$pid/cmdline"
[[ "${#argv[@]}" == 6 && "${argv[1]}" == --experimental-strip-types && "${argv[3]}" == "$config" && "${argv[5]}" == --multimedia-video-review ]]
node="${argv[0]}"
[[ "$node" == "$HOME/"* && -x "$node" && ! -L "$node" && "/proc/$pid/exe" -ef "$node" ]]
[[ "$(realpath -e "$node")" == "$node" && "$("$node" --version)" == v24.24.0 ]]
[[ "$(stat -c '%u:%a:%F' "$config")" == "$(id -u):700:directory" ]]
[[ "$(stat -c '%u:%a:%F' "$HOME/.smm-video-review/video-review.json")" == "$(id -u):600:regular file" ]]
[[ "$(stat -c '%u:%a:%F' "$HOME/.smm-linkedin-video-attempts")" == "$(id -u):700:directory" ]]
node_hash=$(sha256sum "$node" | cut -d' ' -f1)
dropins=$(systemctl --user show "$svc" -p DropInPaths --value)
stage=storage-broker-uid
uid=$(id -u smm-video-broker)
[[ "$uid" != 0 && "$uid" != 65534 && "$uid" != "$(id -u)" ]]
stage=storage-directory-metadata
for d in "$root" "$root/input"; do
  actual=$(sudo stat -c '%u:%a:%F' "$d")
  [[ "$actual" == "$uid:700:directory" ]] || { printf 'STORAGE_METADATA_MISMATCH=%s actual=%s expected=%s\n' "$d" "$actual" "$uid:700:directory" >&2; exit 1; }
done
stage=storage-journal-metadata
for db in video-jobs.sqlite video-intake-admissions.sqlite; do
  actual=$(sudo stat -c '%u:%a:%F' "$root/$db")
  [[ "$actual" == "$uid:600:regular file" ]] || { printf 'STORAGE_METADATA_MISMATCH=%s actual=%s expected=%s\n' "$db" "$actual" "$uid:600:regular file" >&2; exit 1; }
done
# ubuntu cannot traverse the broker's deliberately private 0700 directory.
# Inspect the mount as root; never loosen the broker directory permissions.
stage=storage-private-mount
sudo mountpoint -q "$root/input"
stage=storage-lock-metadata
# GNU stat %F distinguishes empty regular files; check the numeric st_mode
# (0100600 == 0x8180), owner and single link instead, including empty locks.
lock=/var/lib/smm-video-capacity/locks/broker.lock
actual=$(sudo stat -c '%u:%a:%h:%f' "$lock")
[[ "$actual" == "$uid:600:1:8180" ]] || { printf 'STORAGE_LOCK_METADATA_MISMATCH actual=%s expected=%s\n' "$actual" "$uid:600:1:8180" >&2; exit 1; }
for u in smm-video-status smm-video-preview; do
  stage="storage-$u-active"
  systemctl is-active --quiet "$u.socket"
  stage="storage-$u-acl"
  [[ "$(stat -c '%u:%a:%F' "/run/$u.sock")" == "$(id -u):600:socket" ]]
done
for u in smm-video-intake smm-video-decoder; do
  stage="storage-$u-inactive"
  [[ "$(systemctl is-active "$u.socket" || true)" == inactive ]]
done
stage=storage-decoder-root
[[ "$(systemctl show smm-video-decoder@preflight.service -p RootDirectory --value)" == /opt/smm-video-decoder/root ]]
echo VIDEO_ROUTINE_STORAGE_PREFLIGHT_OK
stage=fresh-paths
absent(){ sudo test ! -e "$1" && sudo test ! -L "$1"; }
for f in "$target" /run/smm-video-delegated-intake.sock /run/smm-video-cleanup.sock \
  /etc/smm-video-intake/delegated-receive.json /etc/smm-video-intake/delegated-cleanup.json \
  /etc/smm-video-intake/auto-dispatch.enabled "$config/video-receive-key.der" "$config/video-cleanup-key.der" \
  "$config/video-publication.json"; do
  stage="fresh-path-$f"
  absent "$f"
done
for u in "${units[@]}"; do
  stage="fresh-unit-files-$u"
  for d in /etc/systemd/system /run/systemd/system /usr/lib/systemd/system /usr/local/lib/systemd/system /lib/systemd/system; do
    absent "$d/$u"; absent "$d/$u.d"
  done
  # A template is a file, not a queryable unit. Ask systemd about a
  # concrete, never-started instance while retaining the template-file checks.
  stage="fresh-unit-$u"
  probe="$u"
  if [[ "$u" == *@.service ]]; then
    probe="${u%@.service}@preflight.service"
    for d in /etc/systemd/system /run/systemd/system /usr/lib/systemd/system /usr/local/lib/systemd/system /lib/systemd/system; do
      absent "$d/$probe"; absent "$d/$probe.d"
    done
    # Reject loaded instances too; never take over an already known worker.
    instances=$(systemctl list-units --all --plain --no-legend "${u%@.service}@*.service")
    [[ -z "$instances" ]]
  fi
  # Some systemd releases return nonzero for an absent unit. Only the exact
  # not-found property is accepted; empty output or any other value fails.
  load=$(systemctl show "$probe" -p LoadState --value || true)
  [[ "$load" == not-found ]] || { printf 'VIDEO_ROUTINE_UNIT_CONFLICT=%s LoadState=%s\n' "$probe" "$load" >&2; exit 1; }
done
sudo mkdir -m 0700 "$provision"
locked=1
stage=release
state=$(mktemp -d "$HOME/smm-video-routine-release.XXXXXXXX")
release="$state/release"
git clone --quiet --no-checkout --no-hardlinks "$repo" "$release"
git -C "$release" -c core.hooksPath=/dev/null checkout --quiet --detach "$rev"
[[ "$(git -C "$release" rev-parse HEAD)" == "$rev" ]]
(
  cd "$release"
  export PATH="$(dirname "$node"):$PATH"
  [[ "$(command -v node)" == "$node" ]]
  npm ci --ignore-scripts --no-audit --no-fund
  npm run typecheck
  "$node" --experimental-strip-types --test \
    test/video-cleanup.test.ts test/video-receive-service.test.ts \
    test/video-receive-delegation.test.ts test/video-auto-dispatch.test.ts \
    test/video-attachment-identification.test.ts test/video-upload-approval.test.ts \
    test/video-publication.test.ts test/video-intake-gateway.test.ts
)
stage=readonly-baseline
metadata(){
  curl --silent --show-error --fail --max-time 8 -H 'Host: social.kairoseth.com' \
    http://127.0.0.1:18081/.well-known/oauth-protected-resource/mcp
}
anonymous(){
  curl --silent --show-error --max-time 8 -o /dev/null -w '%{http_code}' \
    -H 'Host: social.kairoseth.com' -H 'Content-Type: application/json' \
    -X POST --data '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}' http://127.0.0.1:18081/mcp
}
metadata > "$state/metadata-before.json"
[[ "$(anonymous)" == 401 ]]
"$node" --experimental-strip-types --input-type=module - "$release" <<'JS'
import {pathToFileURL} from 'node:url';
const {requestInstalledVideoStatusCandidate}=await import(pathToFileURL(process.argv[2]+'/src/runtime/video-status-transport.ts').href);
const r=await requestInstalledVideoStatusCandidate();
if(!['idle','validated'].includes(r.state)||r.ingestionEnabled||r.publicationEnabled)process.exit(1);
console.log('VIDEO_ROUTINE_EXISTING_SLOT_STATE='+r.state);
JS
stage=stage-root-code
# Verify source tree has only regular files before extracting as root.
git -C "$repo" ls-tree -r "$rev" -- src > "$state/source-tree"
while IFS=$'\t' read -r entry path; do
  read -r mode type hash <<< "$entry"
  [[ "$mode" == 100644 && "$type" == blob && "$path" == src/* ]]
done < "$state/source-tree"
sudo mkdir -m 0755 "$target"
made_root=1
git -C "$repo" archive --format=tar "$rev" src | sudo tar -xf - -C "$target" --no-same-owner --no-same-permissions
sudo find "$target/src" -type d -exec chmod 0755 {} +
sudo find "$target/src" -type f -exec chmod 0444 {} +
printf '%s\n' '{"type":"module"}' | sudo tee "$target/package.json" >/dev/null
printf '%s\n' "$rev" | sudo tee "$target/revision" >/dev/null
sudo chmod 0444 "$target/package.json" "$target/revision"
while IFS=$'\t' read -r entry path; do
  read -r mode type hash <<< "$entry"
  [[ "$(sudo git hash-object "$target/$path")" == "$hash" ]]
done < "$state/source-tree"
stage=stage-units
mkdir -m 700 "$state/units"
for u in "${units[@]}"; do
  git -C "$repo" show "$rev:deploy/video/$u" |
    sed -e "s|/opt/smm-video-delegated-intake|$target|g" \
        -e "s|/opt/smm-video-cleanup|$target|g" \
        -e "s|/opt/smm-video-auto-dispatch|$target|g" > "$state/units/$u"
  absent "/etc/systemd/system/$u"
  sudo install -o root -g root -m 0644 "$state/units/$u" "/etc/systemd/system/$u"
  made_units+=("$u")
done
files=()
for u in "${units[@]}"; do files+=("/etc/systemd/system/$u"); done
stage=verify-unit-files
# systemd-analyze verify accepts template file paths, unlike systemctl show.
sudo systemd-analyze verify "${files[@]}"
sudo systemctl daemon-reload
stage=verify-disabled
for u in smm-video-delegated-intake.socket smm-video-cleanup.socket smm-video-auto-dispatch.timer; do
  [[ "$(systemctl is-active "$u" || true)" == inactive ]]
  [[ "$(systemctl is-enabled "$u" || true)" == disabled ]]
done
absent /run/smm-video-delegated-intake.sock
absent /run/smm-video-cleanup.sock
[[ "$(systemctl --user show "$svc" -p MainPID --value)" == "$pid" ]]
[[ "$(systemctl --user show "$svc" -p DropInPaths --value)" == "$dropins" ]]
[[ "$(sha256sum "$node" | cut -d' ' -f1)" == "$node_hash" ]]
metadata > "$state/metadata-after.json"
cmp -s "$state/metadata-before.json" "$state/metadata-after.json"
[[ "$(anonymous)" == 401 ]]
printf '%s\n' "$rev" > "$state/certified-revision"
printf '%s\n' "$ci" > "$state/certified-ci"
printf '%s\n' "$base" > "$state/previous-working-directory"
printf '%s\n' "$pid" > "$state/previous-pid"
printf '%s\n' "$target" > "$state/root-code"
printf '%s\n' "$node_hash" > "$state/node-sha256"
printf '%s\n' "$dropins" > "$state/previous-dropins"
printf '%s\n' STAGED_DISABLED > "$state/state"
success=1
echo VIDEO_ROUTINE_CERTIFIED_RELEASE_STAGED_DISABLED
echo "STAGING_STATE=$state"
echo NO_GATEWAY_RESTART
echo NO_KEYS_GENERATED
echo NO_REAL_VIDEO_TRANSFER
echo NO_FILE_DELETION
echo NO_PUBLICATION
