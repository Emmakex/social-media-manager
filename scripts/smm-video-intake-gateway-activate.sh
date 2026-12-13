#!/usr/bin/env bash
# Copyright (c) 2026 Eduardo Yauri. All rights reserved.
# Discover-only video intake gateway activation. No policy, approval or socket enablement.
set -Eeuo pipefail
umask 077
export LC_ALL=C SYSTEMD_PAGER=cat
stage=arguments
trap 'rc=$?; printf "VIDEO_INTAKE_GATEWAY_ACTIVATION_FAILED_AT=%s RC=%s\\n" "$stage" "$rc" >&2' ERR
stage=operator-identity
[[ "$(id -un)" == ubuntu && "$(hostname -s)" == kairoseth-devops-01 && ( "$#" == 0 || ( "$#" == 1 && "$1" == preflight-only ) ) ]]
stage=checkout
repo="$(git rev-parse --show-toplevel)"
old=9fcfe1a11d1d89feeeba820134f79d5d7d52d512
new=6606063b674c811caff94ff7485efe86bbdd83fc
status_rev=549c1793d2ab106044066c6beceb9449c478c1d0
svc=smm-public-connection.service
drop=""
stage=lock-open
exec 9>"$HOME/.smm-video-intake-activation.lock"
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
check_receive_disabled(){
  [[ "$(systemctl is-active smm-video-intake.socket || true)" == inactive ]]
  [[ "$(systemctl is-enabled smm-video-intake.socket || true)" == disabled ]]
  [[ "$(systemctl is-active smm-video-decoder.socket || true)" == inactive ]]
  [[ "$(systemctl is-enabled smm-video-decoder.socket || true)" == disabled ]]
  [[ "$(cat /opt/smm-video-intake/revision)" == "$status_rev" ]]
  [[ "$(cat /opt/smm-video-decoder/status/revision)" == "$status_rev" ]]
  [[ ! -e "$HOME/.smm-public-connection/routine-video.json" && ! -L "$HOME/.smm-public-connection/routine-video.json" ]]
  [[ ! -e /etc/smm-video-intake/video-intake-approval.json && ! -L /etc/smm-video-intake/video-intake-approval.json ]]
  [[ ! -e /run/smm-video-intake.sock && ! -L /run/smm-video-intake.sock ]]
  [[ ! -e /run/lock/smm-video-decoder-provision && ! -L /run/lock/smm-video-decoder-provision ]]
}
stage=receive-disabled
check_receive_disabled
stage=status-socket
[[ "$(stat -c '%u:%a:%F' /run/smm-video-status.sock)" == "$(id -u):600:socket" ]]
# Choose an override after every effective drop-in, in an already loaded,
# service-specific user directory. Never replace or edit an existing drop-in.
stage=drop-in-precedence
original_dropins="$(systemctl --user show "$svc" -p DropInPaths --value)"
[[ -n "$original_dropins" ]]
read -r -a existing_dropins <<< "$original_dropins"
last_name=""
drop_dir=""
for existing in "${existing_dropins[@]}"; do
  [[ "$existing" =~ ^/[A-Za-z0-9_./-]+\.conf$ ]]
  name="$(basename "$existing")"
  if [[ "$name" > "$last_name" ]]; then last_name="$name"; fi
  parent="$(dirname "$existing")"
  if [[ "$parent" == "$HOME/"* && "$parent" == */"$svc.d" &&
        -d "$parent" && -w "$parent" && "$(realpath -e "$parent")" == "$parent" ]]; then
    [[ -z "$drop_dir" || "$drop_dir" == "$parent" ]] || { echo VIDEO_INTAKE_GATEWAY_MULTIPLE_USER_DROPIN_DIRS >&2; exit 1; }
    drop_dir="$parent"
  fi
done
[[ -n "$drop_dir" && -n "$last_name" && "${#last_name}" -lt 200 ]]
drop="$drop_dir/$last_name.video-intake.conf"
[[ "$(basename "$drop")" > "$last_name" ]]
[[ ! -e "$drop" && ! -L "$drop" ]]
printf 'VIDEO_INTAKE_GATEWAY_DROPIN_AFTER=%s\n' "$last_name"
echo VIDEO_INTAKE_GATEWAY_DROPIN_PRECEDENCE_PLAN_OK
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
echo VIDEO_INTAKE_GATEWAY_PRIVATE_NODE_VERIFIED
stage=gateway-entrypoint
entry="${argv[2]}"
if [[ "$entry" != /* ]]; then entry="$base/$entry"; fi
[[ "$(realpath -e -- "$entry")" == "$base/src/runtime/public-connection.ts" ]]
stage=gateway-config
[[ "${argv[3]}" == "$HOME/.smm-public-connection" && -d "${argv[3]}" ]]
stage=gateway-ca
[[ "${argv[4]}" == "$HOME/"* && -f "${argv[4]}" ]]
stage=gateway-mode
[[ "${argv[5]}" == --multimedia-video-status ]]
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
# Exact reviewed source manifest for the two pinned revisions, no wildcard additions.
stage=source-diff
expected_source_diff="$(cat <<'SOURCE_DIFF'
A	src/mcp/video-intake-tool.ts
A	src/runtime/video-full-e2e-smoke.ts
A	src/runtime/video-installed-storage.ts
A	src/runtime/video-intake-admissions.ts
A	src/runtime/video-intake-approval.ts
A	src/runtime/video-intake-frame.ts
A	src/runtime/video-intake-handler.ts
A	src/runtime/video-intake-recovery-marker.ts
A	src/runtime/video-intake-recovery.ts
A	src/runtime/video-intake-service.ts
A	src/runtime/video-intake-socket.ts
A	src/runtime/video-intake-stage-probe.ts
A	src/runtime/video-intake-systemd-smoke.ts
A	src/runtime/video-private-intake.ts
A	src/runtime/video-quota-smoke.ts
A	src/runtime/video-recovery-status-service.ts
A	src/service/video-intake-executor.ts
M	src/auth/mcp-resource.ts
M	src/mcp/oauth-http-lab.ts
M	src/providers/chatgpt-video-download.ts
M	src/runtime/public-connection.ts
M	src/runtime/video-status-contract.ts
M	src/runtime/video-status-service.ts
M	src/runtime/video-status-transport.ts
SOURCE_DIFF
)"
actual_source_diff="$(git -C "$repo" diff --no-renames --name-status "$old" "$new" -- src | LC_ALL=C sort)"
if [[ "$actual_source_diff" != "$expected_source_diff" ]]; then
  echo VIDEO_INTAKE_GATEWAY_UNREVIEWED_EXISTING_SOURCE_CHANGE >&2
  diff -u <(printf '%s\n' "$expected_source_diff") <(printf '%s\n' "$actual_source_diff") >&2 || true
  exit 1
fi
# The offline provider contract and dependencies must remain byte-identical.
git -C "$repo" diff --quiet "$old" "$new" -- src/providers/linkedin-rest-video-contract.ts
echo VIDEO_INTAKE_GATEWAY_EXACT_SOURCE_MANIFEST_VERIFIED
echo VIDEO_INTAKE_GATEWAY_GATEWAY_BASELINE_VERIFIED
if [[ "$#" == 1 ]]; then echo VIDEO_INTAKE_GATEWAY_PREFLIGHT_ONLY_NO_DEPLOYMENT; exit 0; fi
stage=stage-release
state="$(mktemp -d "$HOME/smm-video-intake-gateway.XXXXXXXX")"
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
  "$node" --experimental-strip-types --test test/video-reference-gateway.test.ts test/video-status-gateway.test.ts test/video-intake-gateway.test.ts test/video-intake-executor.test.ts test/chatgpt-video-download.test.ts test/video-intake-socket.test.ts
)
"$node" --experimental-strip-types --input-type=module - "$release" <<'JS'
import {pathToFileURL} from 'node:url';
const {requestInstalledVideoStatusCandidate}=await import(pathToFileURL(process.argv[2]+'/src/runtime/video-status-transport.ts').href);
const r=await requestInstalledVideoStatusCandidate();
if(r.state!=='idle'||r.ingestionEnabled||r.publicationEnabled)process.exit(1);
console.log('VIDEO_INTAKE_GATEWAY_LOCAL_IDLE_VERIFIED');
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
stage=baseline-metadata
metadata > "$state/metadata-before.json"
stage=baseline-anonymous
[[ "$(anonymous)" == 401 ]]
stage=baseline-process-continuity
[[ "$(systemctl --user show "$svc" -p MainPID --value)" == "$pid" ]]
[[ "/proc/$pid/exe" -ef "$node" && "$(sha256sum "$node" | cut -d' ' -f1)" == "$node_digest" ]]
stage=drop-in-continuity
[[ "$(systemctl --user show "$svc" -p DropInPaths --value)" == "$original_dropins" ]]
[[ ! -e "$drop" && ! -L "$drop" ]]
printf '%s\n' "$base" > "$state/previous-working-directory"
printf '%s\n' "$pid" > "$state/previous-pid"
cat > "$state/expected.conf" <<EOF
[Service]
WorkingDirectory=$release
ExecStart=
ExecStart=$node --experimental-strip-types $release/src/runtime/public-connection.ts ${argv[3]} ${argv[4]} --multimedia-video-intake
EOF
cat > "$state/rollback.sh" <<'ROLLBACK'
#!/usr/bin/env bash
set -Eeuo pipefail
export SYSTEMD_PAGER=cat
state="$1"
drop="$2"
svc=smm-public-connection.service
if [[ -L "$drop" ]]; then echo VIDEO_INTAKE_GATEWAY_ROLLBACK_CONFLICT >&2; exit 1; fi
if [[ ! -e "$drop" ]]; then exit 0; fi
cmp -s "$state/expected.conf" "$drop" || { echo VIDEO_INTAKE_GATEWAY_ROLLBACK_CONFLICT >&2; exit 1; }
rm -- "$drop"
systemctl --user daemon-reload
[[ "$(systemctl --user show "$svc" -p WorkingDirectory --value)" == "$(cat "$state/previous-working-directory")" ]]
if [[ -f "$state/restart-requested" ]]; then
  systemctl --user restart "$svc"
  systemctl --user is-active --quiet "$svc"
  echo VIDEO_INTAKE_GATEWAY_GATEWAY_ROLLED_BACK
else
  [[ "$(systemctl --user show "$svc" -p MainPID --value)" == "$(cat "$state/previous-pid")" ]]
  systemctl --user is-active --quiet "$svc"
  echo VIDEO_INTAKE_GATEWAY_OVERRIDE_ROLLED_BACK_NO_RESTART
fi
ROLLBACK
bash -n "$state/rollback.sh"
unit="smm-video-intake-rollback-$(date +%s)-$$"
armed=0
changed=0
cleanup(){
  local rc=$?
  trap - EXIT
  if [[ "$rc" != 0 ]]; then printf 'VIDEO_INTAKE_GATEWAY_ACTIVATION_FAILED_STAGE=%s RC=%s\n' "$stage" "$rc" >&2; fi
  if [[ "$rc" != 0 && "$armed" == 1 ]]; then
    if /usr/bin/bash "$state/rollback.sh" "$state" "$drop"; then
      systemctl --user stop "$unit.timer" || true
    else
      echo VIDEO_INTAKE_GATEWAY_MANUAL_RECOVERY_REQUIRED >&2
    fi
  fi
  exit "$rc"
}
trap cleanup EXIT
stage=arm-rollback
check_receive_disabled
systemd-run --user --quiet --on-active=15m --timer-property=AccuracySec=1s \
  --unit="$unit" /usr/bin/bash "$state/rollback.sh" "$state" "$drop"
armed=1
systemctl --user is-active --quiet "$unit.timer"
echo VIDEO_INTAKE_GATEWAY_ROLLBACK_ARMED
# No overwrite of an existing override.
stage=install-override
( set -o noclobber; cat "$state/expected.conf" > "$drop" )
changed=1
stage=reload-unit
systemctl --user daemon-reload
stage=effective-drop-in
effective_dropins="$(systemctl --user show "$svc" -p DropInPaths --value)"
read -r -a loaded_dropins <<< "$effective_dropins"
expected_loaded="$(printf '%s\n' "${existing_dropins[@]}" "$drop" | LC_ALL=C sort)"
actual_loaded="$(printf '%s\n' "${loaded_dropins[@]}" | LC_ALL=C sort)"
[[ "$actual_loaded" == "$expected_loaded" ]]
stage=effective-working-directory
[[ "$(systemctl --user show "$svc" -p WorkingDirectory --value)" == "$release" ]]
stage=effective-execstart
effective_exec="$(systemctl --user show "$svc" -p ExecStart --value)"
expected_argv="$node --experimental-strip-types $release/src/runtime/public-connection.ts ${argv[3]} ${argv[4]} --multimedia-video-intake"
[[ "$effective_exec" == "{ path=$node ; argv[]=$expected_argv ;"* ]]
echo VIDEO_INTAKE_GATEWAY_EFFECTIVE_OVERRIDE_VERIFIED
stage=restart-gateway
touch "$state/restart-requested"
systemctl --user restart "$svc"
stage=wait-for-gateway
ready=0
deadline=$((SECONDS+90))
while (( SECONDS < deadline )); do
  if systemctl --user is-active --quiet "$svc" &&
     metadata > "$state/metadata-after.json" 2>/dev/null; then
    ready=1
    break
  fi
  sleep 1
done
if [[ "$ready" != 1 ]]; then
  systemctl --user show "$svc" -p ActiveState -p SubState -p Result -p ExecMainCode -p ExecMainStatus -p NRestarts
  # Only known constant startup markers, never raw logs or configuration.
  journalctl --user -u "$svc" --since '-2 minutes' --no-pager -o cat |
    grep -oE 'PUBLIC_CONNECTION_START_FAILED|PUBLIC_CONNECTION_LOOPBACK_READY|ERR_MODULE_NOT_FOUND|EADDRINUSE|ECONNREFUSED|ETIMEDOUT|MongoServerSelectionError|status=203/EXEC|status=200/CHDIR' |
    tail -n 20 || true
  exit 1
fi
echo VIDEO_INTAKE_GATEWAY_GATEWAY_LISTENER_READY
stage=compare-metadata
cmp -s "$state/metadata-before.json" "$state/metadata-after.json"
stage=anonymous-denial
[[ "$(anonymous)" == 401 ]]
stage=effective-release
[[ "$(systemctl --user show "$svc" -p WorkingDirectory --value)" == "$release" ]]
stage=verify-new-pid
newpid="$(systemctl --user show "$svc" -p MainPID --value)"
[[ "$newpid" =~ ^[1-9][0-9]*$ && "$newpid" != "$pid" ]]
stage=verify-new-argv
mapfile -d '' -t after < "/proc/$newpid/cmdline"
[[ "${#after[@]}" == 6 && "${after[0]}" == "$node" && "${after[1]}" == --experimental-strip-types &&
   "${after[2]}" == "$release/src/runtime/public-connection.ts" && "${after[3]}" == "${argv[3]}" &&
   "${after[4]}" == "${argv[4]}" && "${after[5]}" == --multimedia-video-intake ]]
stage=verify-node-continuity
[[ "/proc/$newpid/exe" -ef "$node" && "$(sha256sum "$node" | cut -d' ' -f1)" == "$node_digest" ]]
echo VIDEO_INTAKE_GATEWAY_PRIVATE_NODE_UNCHANGED
stage=verify-status-socket
[[ "$(systemctl is-active smm-video-status.socket)" == active ]]
stage=verify-decoder-disabled
[[ "$(systemctl is-active smm-video-decoder.socket || true)" == inactive ]]
stage=verify-receive-disabled
check_receive_disabled
stage=verify-rollback-timer
systemctl --user is-active --quiet "$unit.timer"
echo VIDEO_INTAKE_GATEWAY_GATEWAY_MODE_ACTIVE
echo VIDEO_INTAKE_GATEWAY_OAUTH_METADATA_UNCHANGED
echo VIDEO_INTAKE_GATEWAY_ANONYMOUS_DENIED
echo "ROLLBACK_TIMER=$unit.timer"
echo "STATE=$state"
echo VIDEO_INTAKE_DISCOVERY_ONLY
echo NO_NEW_OAUTH_SCOPES
echo NO_REAL_VIDEO_TRANSFER
echo NO_PUBLICATION
