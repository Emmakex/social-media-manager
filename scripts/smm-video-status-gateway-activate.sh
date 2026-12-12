#!/usr/bin/env bash
# Copyright (c) 2026 Eduardo Yauri. All rights reserved.
# Activate only the reviewed status-tool revision. Retain independent timed rollback.
set -Eeuo pipefail
umask 077
export LC_ALL=C SYSTEMD_PAGER=cat
stage=arguments
trap 'rc=$?; printf "VIDEO_STATUS_ACTIVATION_FAILED_AT=%s RC=%s\\n" "$stage" "$rc" >&2' ERR
stage=operator-identity
[[ "$(id -un)" == ubuntu && "$(hostname -s)" == kairoseth-devops-01 && ( "$#" == 0 || ( "$#" == 1 && "$1" == preflight-only ) ) ]]
stage=checkout
repo="$(git rev-parse --show-toplevel)"
old=88ad51737dc04263b683021c3ebe28c6b3c507cc
new=9fcfe1a11d1d89feeeba820134f79d5d7d52d512
status_rev=9af0f8dfd4382c1c472f3adc9dc2b55a6852be3e
svc=smm-public-connection.service
drop="$HOME/.config/systemd/user/$svc.d/zzzz-video-status.conf"
stage=lock-open
exec 9>"$HOME/.smm-video-status-activation.lock"
stage=lock-acquire
flock -n 9
stage=gateway-active
[[ "$(systemctl --user is-active "$svc")" == active ]]
stage=status-active
[[ "$(systemctl is-active smm-video-status.socket)" == active ]]
stage=status-enabled
[[ "$(systemctl is-enabled smm-video-status.socket)" == enabled ]]
stage=decoder-disabled
[[ "$(systemctl is-active smm-video-decoder.socket || true)" == inactive ]]
stage=status-revision
[[ "$(cat /opt/smm-video-decoder/status/revision)" == "$status_rev" ]]
stage=status-socket
[[ "$(stat -c '%u:%a:%F' /run/smm-video-status.sock)" == "$(id -u):600:socket" ]]
stage=override-absent
[[ ! -e "$drop" && ! -L "$drop" ]]
stage=gateway-pid-read
pid="$(systemctl --user show "$svc" -p MainPID --value)"
stage=gateway-pid
[[ "$pid" =~ ^[1-9][0-9]*$ ]]
stage=gateway-working-directory-read
base="$(systemctl --user show "$svc" -p WorkingDirectory --value)"
stage=gateway-working-directory
[[ "$base" == "$HOME/"* && "$(readlink -f "/proc/$pid/cwd")" == "$base" ]]
stage=gateway-revision
[[ "$(git -C "$base" rev-parse HEAD)" == "$old" ]]
stage=gateway-source-clean
git -C "$base" diff --quiet HEAD -- src package.json package-lock.json
stage=gateway-untracked-source
[[ -z "$(git -C "$base" ls-files --others --exclude-standard -- src)" ]]
stage=gateway-argv-read
mapfile -d '' -t argv < "/proc/$pid/cmdline"
stage=gateway-argv-count
[[ "${#argv[@]}" == 6 ]]
stage=gateway-node
node="$HOME/smm-node-dec09.D9Z61uVl/node-v24.24.0-private/node"
[[ "${argv[0]}" == "$node" && "${argv[1]}" == --experimental-strip-types ]]
[[ -f "$node" && -x "$node" && ! -L "$node" && "$(realpath -e -- "$node")" == "$node" ]]
[[ "/proc/$pid/exe" -ef "$node" ]]
node_uid="$(stat -c %u "$node")"
[[ "$node_uid" == 0 || "$node_uid" == "$(id -u)" ]]
node_mode="$(stat -c %a "$node")"
[[ "$node_mode" =~ ^[0-7]{3,4}$ ]]
(( (8#$node_mode & 0022) == 0 ))
[[ "$("$node" --version)" == v24.24.0 ]]
node_digest="$(sha256sum "$node" | cut -d' ' -f1)"
echo VIDEO_STATUS_PRIVATE_NODE_VERIFIED
stage=gateway-entrypoint
entry="${argv[2]}"
if [[ "$entry" != /* ]]; then entry="$base/$entry"; fi
[[ "$(realpath -e -- "$entry")" == "$base/src/runtime/public-connection.ts" ]]
stage=gateway-config
[[ "${argv[3]}" == "$HOME/.smm-public-connection" && -d "${argv[3]}" ]]
stage=gateway-ca
[[ "${argv[4]}" == "$HOME/"* && -f "${argv[4]}" ]]
stage=gateway-mode
[[ "${argv[5]}" == --multimedia-video-reference ]]
# Refuse unsafe systemd quoting/substitution characters rather than interpolate them.
stage=safe-paths
for p in "$HOME" "$base" "$drop" "$node" "${argv[3]}" "${argv[4]}"; do
  [[ "$p" =~ ^/[A-Za-z0-9_./-]+$ ]]
done
stage=candidate-exists
git -C "$repo" cat-file -e "$new^{commit}"
stage=candidate-ancestry
git -C "$repo" merge-base --is-ancestor "$old" "$new"
stage=dependency-continuity
git -C "$repo" diff --quiet "$old" "$new" -- package.json package-lock.json
# Existing source modules may change only at the reviewed policy/registration points.
stage=source-diff
while IFS=$'\t' read -r kind path; do
  [[ -z "$kind" ]] && continue
  if [[ "$kind" == A ]]; then continue; fi
  [[ "$kind" == M ]] || exit 1
  case "$path" in
    src/auth/mcp-resource.ts|src/mcp/oauth-http-lab.ts|src/runtime/public-connection.ts) ;;
    *) echo VIDEO_STATUS_UNREVIEWED_EXISTING_SOURCE_CHANGE >&2; exit 1;;
  esac
done < <(git -C "$repo" diff --name-status "$old" "$new" -- src)
echo VIDEO_STATUS_GATEWAY_BASELINE_VERIFIED
if [[ "$#" == 1 ]]; then echo VIDEO_STATUS_PREFLIGHT_ONLY_NO_DEPLOYMENT; exit 0; fi
stage=stage-release
state="$(mktemp -d "$HOME/smm-video-status-gateway.XXXXXXXX")"
release="$state/release"
git clone --quiet --no-checkout --no-hardlinks "$repo" "$release"
git -C "$release" checkout --quiet --detach "$new"
[[ "$(git -C "$release" rev-parse HEAD)" == "$new" ]]
(
  cd "$release"
  export PATH="$(dirname "$node"):$PATH"
  [[ "$(command -v node)" == "$node" ]]
  npm ci --ignore-scripts --no-audit --no-fund
  npm run typecheck
  "$node" --experimental-strip-types --test test/video-reference-gateway.test.ts test/video-status-gateway.test.ts test/video-status-transport.test.ts
)
"$node" --experimental-strip-types --input-type=module - "$release" <<'JS'
import {pathToFileURL} from 'node:url';
const {requestInstalledVideoStatusCandidate}=await import(pathToFileURL(process.argv[2]+'/src/runtime/video-status-transport.ts').href);
const r=await requestInstalledVideoStatusCandidate();
if(r.state!=='idle'||r.ingestionEnabled||r.publicationEnabled)process.exit(1);
console.log('VIDEO_STATUS_LOCAL_IDLE_VERIFIED');
JS
metadata(){
  curl --silent --show-error --fail --max-time 8 -H 'Host: social.kairoseth.com' \
    http://127.0.0.1:18081/.well-known/oauth-protected-resource/mcp
}
anonymous(){
  curl --silent --show-error --max-time 8 -o /dev/null -w '%{http_code}' \
    -H 'Host: social.kairoseth.com' -H 'Content-Type: application/json' \
    -X POST --data '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}' \
    http://127.0.0.1:18081/mcp
}
metadata > "$state/metadata-before.json"
[[ "$(anonymous)" == 401 ]]
[[ "$(systemctl --user show "$svc" -p MainPID --value)" == "$pid" ]]
[[ "/proc/$pid/exe" -ef "$node" && "$(sha256sum "$node" | cut -d' ' -f1)" == "$node_digest" ]]
mkdir -p "$(dirname "$drop")"
[[ ! -e "$drop" && ! -L "$drop" ]]
cat > "$state/expected.conf" <<EOF
[Service]
WorkingDirectory=$release
ExecStart=
ExecStart=$node --experimental-strip-types $release/src/runtime/public-connection.ts ${argv[3]} ${argv[4]} --multimedia-video-status
EOF
cat > "$state/rollback.sh" <<'ROLLBACK'
#!/usr/bin/env bash
set -Eeuo pipefail
export SYSTEMD_PAGER=cat
state="$1"
drop="$2"
svc=smm-public-connection.service
if [[ -L "$drop" ]]; then echo VIDEO_STATUS_ROLLBACK_CONFLICT >&2; exit 1; fi
if [[ ! -e "$drop" ]]; then exit 0; fi
cmp -s "$state/expected.conf" "$drop" || { echo VIDEO_STATUS_ROLLBACK_CONFLICT >&2; exit 1; }
rm -- "$drop"
systemctl --user daemon-reload
systemctl --user restart "$svc"
systemctl --user is-active --quiet "$svc"
echo VIDEO_STATUS_GATEWAY_ROLLED_BACK
ROLLBACK
bash -n "$state/rollback.sh"
unit="smm-video-status-rollback-$(date +%s)-$$"
armed=0
changed=0
cleanup(){
  local rc=$?
  trap - EXIT
  if [[ "$rc" != 0 ]]; then printf 'VIDEO_STATUS_ACTIVATION_EXIT_RC=%s\n' "$rc" >&2; fi
  if [[ "$rc" != 0 && "$armed" == 1 ]]; then
    if /usr/bin/bash "$state/rollback.sh" "$state" "$drop"; then
      systemctl --user stop "$unit.timer" || true
    else
      echo VIDEO_STATUS_MANUAL_RECOVERY_REQUIRED >&2
    fi
  fi
  exit "$rc"
}
trap cleanup EXIT
systemd-run --user --quiet --on-active=15m --timer-property=AccuracySec=1s \
  --unit="$unit" /usr/bin/bash "$state/rollback.sh" "$state" "$drop"
armed=1
systemctl --user is-active --quiet "$unit.timer"
echo VIDEO_STATUS_ROLLBACK_ARMED
# No overwrite of an existing override.
( set -o noclobber; cat "$state/expected.conf" > "$drop" )
changed=1
systemctl --user daemon-reload
systemctl --user restart "$svc"
ready=0
for _ in {1..20}; do
  if systemctl --user is-active --quiet "$svc" && metadata > "$state/metadata-after.json"; then ready=1; break; fi
  sleep 1
done
[[ "$ready" == 1 ]]
cmp -s "$state/metadata-before.json" "$state/metadata-after.json"
[[ "$(anonymous)" == 401 ]]
[[ "$(systemctl --user show "$svc" -p WorkingDirectory --value)" == "$release" ]]
newpid="$(systemctl --user show "$svc" -p MainPID --value)"
[[ "$newpid" =~ ^[1-9][0-9]*$ && "$newpid" != "$pid" ]]
mapfile -d '' -t after < "/proc/$newpid/cmdline"
[[ "${#after[@]}" == 6 && "${after[0]}" == "$node" && "${after[1]}" == --experimental-strip-types &&
   "${after[2]}" == "$release/src/runtime/public-connection.ts" && "${after[3]}" == "${argv[3]}" &&
   "${after[4]}" == "${argv[4]}" && "${after[5]}" == --multimedia-video-status ]]
[[ "/proc/$newpid/exe" -ef "$node" && "$(sha256sum "$node" | cut -d' ' -f1)" == "$node_digest" ]]
echo VIDEO_STATUS_PRIVATE_NODE_UNCHANGED
[[ "$(systemctl is-active smm-video-status.socket)" == active ]]
[[ "$(systemctl is-active smm-video-decoder.socket || true)" == inactive ]]
systemctl --user is-active --quiet "$unit.timer"
echo VIDEO_STATUS_GATEWAY_MODE_ACTIVE
echo VIDEO_STATUS_OAUTH_METADATA_UNCHANGED
echo VIDEO_STATUS_ANONYMOUS_DENIED
echo "ROLLBACK_TIMER=$unit.timer"
echo "STATE=$state"
echo NO_NEW_OAUTH_SCOPES
echo NO_REAL_VIDEO_TRANSFER
echo NO_PUBLICATION
