#!/usr/bin/env bash
# Narrow gateway upgrade for read-only approved hash recovery.
# Execute from a CI-certified checkout; no upload, post or grant mutation.
set -Eeuo pipefail
umask 077
export LC_ALL=C SYSTEMD_PAGER=cat
[[ "$(id -un)" == ubuntu && "$(hostname -s)" == kairoseth-devops-01 && "$#" == 0 ]]
exec 9>"$HOME/.smm-video-routine-stage.lock"
flock -n 9
svc=smm-public-connection.service
base=499af2c3ed68cabc357887f10b0cbc4ca44f55f3
repo=$(git rev-parse --show-toplevel)
rev=$(git -C "$repo" rev-parse HEAD)
[[ "$rev" =~ ^[a-f0-9]{40}$ ]]
git -C "$repo" diff --quiet HEAD -- src package.json package-lock.json
[[ -z "$(git -C "$repo" ls-files --others --exclude-standard -- src)" ]]
expected=$'src/mcp/video-publication-tools.ts\nsrc/service/video-publication.ts'
[[ "$(git -C "$repo" diff --name-only "$base" "$rev" -- src package.json package-lock.json)" == "$expected" ]]
systemctl --user is-active --quiet "$svc"
pid=$(systemctl --user show "$svc" -p MainPID --value)
[[ "$pid" =~ ^[1-9][0-9]*$ ]]
old=$(readlink -f "/proc/$pid/cwd")
[[ "$(systemctl --user show "$svc" -p WorkingDirectory --value)" == "$old" ]]
[[ "$(git -C "$old" rev-parse HEAD)" == "$base" ]]
git -C "$old" diff --quiet HEAD -- src package.json package-lock.json
[[ -z "$(git -C "$old" ls-files --others --exclude-standard -- src)" ]]
mapfile -d '' -t argv < "/proc/$pid/cmdline"
[[ "${#argv[@]}" == 6 && "${argv[1]}" == --experimental-strip-types && "${argv[2]}" == "$old/src/runtime/public-connection.ts" && "${argv[5]}" == --multimedia-video-complete ]]
node="${argv[0]}"
config="${argv[3]}"
ca="${argv[4]}"
gate="$config/video-publication.json"
[[ "$config" == "$HOME/.smm-public-connection" && "$node" == "$HOME/"* && "$ca" == "$HOME/"* && -f "$ca" && "/proc/$pid/exe" -ef "$node" ]]
[[ "$("$node" --version)" == v24.24.0 ]]
[[ "$(stat -c '%u:%a:%F' "$gate")" == "$(id -u):600:regular file" && ! -L "$gate" ]]
gate_digest=$(sha256sum "$gate")
dropins=$(systemctl --user show "$svc" -p DropInPaths --value)
read -r -a drops <<< "$dropins"
[[ "${#drops[@]}" -ge 1 ]]
last="${drops[-1]}"
[[ "$last" == "$HOME/"* && "$last" == */"$svc.d/"*.video-publication.conf && -f "$last" && ! -L "$last" ]]
drop="$last.receipt-recovery.conf"
[[ ! -e "$drop" && ! -L "$drop" ]]
state=$(mktemp -d "$HOME/smm-video-receipt-upgrade.XXXXXXXX")
release="$state/release"
git clone --quiet --no-hardlinks --no-checkout "$repo" "$release"
git -C "$release" checkout --quiet --detach "$rev"
[[ "$(git -C "$release" rev-parse HEAD)" == "$rev" ]]
# Dependency manifests are identical to the already certified live release.
cmp "$old/package-lock.json" "$release/package-lock.json"
cmp "$old/package.json" "$release/package.json"
[[ -d "$old/node_modules" && ! -L "$old/node_modules" ]]
cp -a "$old/node_modules" "$release/node_modules"
for f in "$node" "$config" "$ca" "$release" "$drop"; do [[ "$f" =~ ^/[A-Za-z0-9_./-]+$ ]]; done
metadata(){ curl --silent --show-error --fail --max-time 8 -H 'Host: social.kairoseth.com' http://127.0.0.1:18081/.well-known/oauth-protected-resource/mcp; }
anonymous(){ curl --silent --show-error --max-time 8 -o /dev/null -w '%{http_code}' -H 'Host: social.kairoseth.com' -H 'Content-Type: application/json' -X POST --data '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}' http://127.0.0.1:18081/mcp; }
slot(){
  "$node" --experimental-strip-types --input-type=module - "$release" <<'JS'
import {pathToFileURL} from 'node:url';
const {requestInstalledVideoStatusCandidate}=await import(pathToFileURL(process.argv[2]+'/src/runtime/video-status-transport.ts').href);
const r=await requestInstalledVideoStatusCandidate();
if(r.state!=='validated'||r.publicationEnabled)throw Error('expected retained validated original');
console.log(r.state);
JS
}
metadata > "$state/metadata-before.json"
[[ "$(anonymous)" == 401 ]]
[[ "$(slot)" == validated ]]
printf '%s\n' "$drop" > "$state/drop-path"
printf '%s\n' "$old" > "$state/old-release"
cat > "$state/expected.conf" <<EOF
[Service]
WorkingDirectory=$release
ExecStart=
ExecStart=$node --experimental-strip-types $release/src/runtime/public-connection.ts $config $ca --multimedia-video-complete
EOF
cat > "$state/rollback.sh" <<'ROLLBACK'
#!/usr/bin/env bash
set -Eeuo pipefail
a="$1"
[[ ! -e "$a/committed" ]] || exit 0
svc=smm-public-connection.service
drop=$(cat "$a/drop-path")
if [[ -e "$drop" || -L "$drop" ]]; then
  [[ ! -L "$drop" ]] && cmp -s "$a/expected.conf" "$drop" || { echo RECEIPT_ROLLBACK_CONFLICT >&2; exit 1; }
  rm -- "$drop"
  systemctl --user daemon-reload
  systemctl --user restart "$svc"
  systemctl --user is-active --quiet "$svc"
  [[ "$(systemctl --user show "$svc" -p WorkingDirectory --value)" == "$(cat "$a/old-release")" ]]
fi
ROLLBACK
bash -n "$state/rollback.sh"
unit="smm-video-receipt-rollback-$(date +%s)-$$"
armed=0
success=0
finish(){
  local rc=$?
  trap - EXIT
  if [[ "$armed" == 1 && "$success" != 1 ]]; then
    if bash "$state/rollback.sh" "$state"; then systemctl --user stop "$unit.timer" || true; else echo RECEIPT_ROLLBACK_FAILED >&2; rc=1; fi
  fi
  echo "RECEIPT_UPGRADE_STATE=$state"
  exit "$rc"
}
trap finish EXIT
systemd-run --user --quiet --on-active=10m --timer-property=AccuracySec=1s --unit="$unit" /usr/bin/bash "$state/rollback.sh" "$state"
armed=1
systemctl --user is-active --quiet "$unit.timer"
[[ "$(systemctl --user show "$svc" -p MainPID --value)" == "$pid" && "$(systemctl --user show "$svc" -p DropInPaths --value)" == "$dropins" && "$(sha256sum "$gate")" == "$gate_digest" ]]
( set -o noclobber; cat "$state/expected.conf" > "$drop" )
systemctl --user daemon-reload
[[ "$(systemctl --user show "$svc" -p WorkingDirectory --value)" == "$release" ]]
systemctl --user restart "$svc"
for i in {1..20}; do
  if metadata > "$state/metadata-after.json" 2>/dev/null; then break; fi
  sleep 1
done
systemctl --user is-active --quiet "$svc"
cmp -s "$state/metadata-before.json" "$state/metadata-after.json"
[[ "$(anonymous)" == 401 && "$(slot)" == validated && "$(sha256sum "$gate")" == "$gate_digest" ]]
newpid=$(systemctl --user show "$svc" -p MainPID --value)
[[ "$(readlink -f "/proc/$newpid/cwd")" == "$release" ]]
mapfile -d '' -t live < "/proc/$newpid/cmdline"
[[ "${#live[@]}" == 6 && "${live[0]}" == "$node" && "${live[2]}" == "$release/src/runtime/public-connection.ts" && "${live[5]}" == --multimedia-video-complete ]]
touch "$state/committed"
success=1
systemctl --user stop "$unit.timer"
echo VIDEO_RECEIPT_RECOVERY_ACTIVE
echo OAUTH_METADATA_UNCHANGED
echo PUBLICATION_GATE_UNCHANGED
echo SOURCE_RETAINED
echo NO_UPLOAD
echo NO_PUBLICATION
