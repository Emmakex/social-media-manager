#!/usr/bin/env bash
# Copyright (c) 2026 Eduardo Yauri. All rights reserved.
# Reuse certified staged release. No video publication gate or media action.
set -Eeuo pipefail
umask 077
export LC_ALL=C SYSTEMD_PAGER=cat
rev=499af2c3ed68cabc357887f10b0cbc4ca44f55f3
baseline=107af141700bcbf3c6ff7e403131cb1ac9fd0d45
target=/opt/smm-video-routine-$rev
svc=smm-public-connection.service
config="$HOME/.smm-public-connection"
authority=/etc/smm-video-intake
stage=arguments
trap 'rc=$?; echo "VIDEO_ROUTINE_ACTIVATION_FAILED_AT=$stage RC=$rc" >&2' ERR
[[ "$(id -un)" == ubuntu && "$(hostname -s)" == kairoseth-devops-01 && "$#" == 1 ]]
state="$1"
[[ "$state" =~ ^/home/ubuntu/smm-video-routine-release\.[A-Za-z0-9]+$ && "$(realpath -e "$state")" == "$state" ]]
[[ "$(stat -c '%u:%a:%F' "$state")" == "$(id -u):700:directory" ]]
release="$state/release"
repo=$(git rev-parse --show-toplevel)
[[ "$(cat "$state/state")" == STAGED_DISABLED && "$(cat "$state/certified-revision")" == "$rev" ]]
[[ "$(cat "$state/certified-ci")" == 49543140357 && "$(cat "$state/root-code")" == "$target" ]]
git -C "$repo" cat-file -e "$rev^{commit}"
sudo -v
exec 9>"$HOME/.smm-video-routine-stage.lock"
flock -n 9
units=(smm-video-delegated-intake.socket smm-video-delegated-intake@.service smm-video-cleanup.socket smm-video-cleanup@.service smm-video-auto-dispatch.service smm-video-auto-dispatch.timer)
starts=(smm-video-decoder.socket smm-video-delegated-intake.socket smm-video-cleanup.socket smm-video-auto-dispatch.timer)
absent(){ sudo test ! -e "$1" && sudo test ! -L "$1"; }
stage=baseline
systemctl --user is-active --quiet "$svc"
pid=$(systemctl --user show "$svc" -p MainPID --value)
base=$(systemctl --user show "$svc" -p WorkingDirectory --value)
[[ "$pid" =~ ^[1-9][0-9]*$ && "$base" == "$(cat "$state/previous-working-directory")" && "$(readlink -f "/proc/$pid/cwd")" == "$base" ]]
[[ "$(git -C "$base" rev-parse HEAD)" == "$baseline" ]]
git -C "$base" diff --quiet HEAD -- src package.json package-lock.json
[[ -z "$(git -C "$base" ls-files --others --exclude-standard -- src)" ]]
mapfile -d '' -t argv < "/proc/$pid/cmdline"
[[ "${#argv[@]}" == 6 && "${argv[1]}" == --experimental-strip-types && "${argv[3]}" == "$config" && "${argv[5]}" == --multimedia-video-review ]]
node="${argv[0]}"
ca="${argv[4]}"
[[ "$node" == "$HOME/"* && "$ca" == "$HOME/"* && -f "$ca" && "/proc/$pid/exe" -ef "$node" && "$(realpath -e "$node")" == "$node" ]]
[[ "$("$node" --version)" == v24.24.0 && "$(sha256sum "$node" | cut -d' ' -f1)" == "$(cat "$state/node-sha256")" ]]
[[ "$(stat -c '%u:%a:%F' "$config")" == "$(id -u):700:directory" && "$(sudo stat -c '%u:%a:%F' "$authority")" == 0:755:directory ]]
dropins=$(systemctl --user show "$svc" -p DropInPaths --value)
[[ "$dropins" == "$(cat "$state/previous-dropins")" && -n "$dropins" ]]
read -r -a existing <<< "$dropins"
last=""
dropdir=""
for f in "${existing[@]}"; do
  [[ "$f" =~ ^/[A-Za-z0-9_./-]+\.conf$ ]]
  n=$(basename "$f")
  if [[ "$n" > "$last" ]]; then last="$n"; fi
  d=$(dirname "$f")
  if [[ "$d" == "$HOME/"* && "$d" == */"$svc.d" && -w "$d" && "$(realpath -e "$d")" == "$d" ]]; then
    [[ -z "$dropdir" || "$dropdir" == "$d" ]]
    dropdir="$d"
  fi
done
[[ -n "$dropdir" && -n "$last" && "${#last}" -lt 180 ]]
drop="$dropdir/$last.video-routine.conf"
for f in "$node" "$ca" "$release" "$config" "$drop"; do [[ "$f" =~ ^/[A-Za-z0-9_./-]+$ ]]; done
absent "$drop"
stage=verify-staged-release
[[ "$(realpath -e "$release")" == "$release" && "$(git -C "$release" rev-parse HEAD)" == "$rev" ]]
git -C "$release" diff --quiet HEAD -- src package.json package-lock.json
[[ -z "$(git -C "$release" ls-files --others --exclude-standard -- src)" ]]
[[ "$(sudo stat -c '%u:%a:%F' "$target")" == 0:755:directory && "$(sudo realpath -e "$target")" == "$target" ]]
sudo grep -Fxq "$rev" "$target/revision"
[[ "$(sudo stat -c '%u:%a:%h:%f' "$target/revision")" == 0:444:1:8124 ]]
[[ "$(sudo stat -c '%u:%a:%h:%f' "$target/package.json")" == 0:444:1:8124 ]]
[[ "$(sudo cat "$target/package.json")" == '{"type":"module"}' ]]
[[ -z "$(sudo find "$target/src" ! -type d ! -type f -print -quit)" ]]
[[ -z "$(sudo find "$target/src" -type d ! -user root -print -quit)" ]]
[[ -z "$(sudo find "$target/src" -type d ! -perm 0755 -print -quit)" ]]
expected=$(git -C "$repo" ls-tree -r --name-only "$rev" -- src | sort)
actual=$(sudo find "$target/src" -type f -printf '%P\n' | sed 's|^|src/|' | sort)
[[ "$expected" == "$actual" ]]
while IFS=$'\t' read -r entry f; do
  read -r mode type hash <<< "$entry"
  [[ "$mode" == 100644 && "$type" == blob && "$f" == src/* ]]
  [[ "$(sudo stat -c '%u:%a:%h:%f' "$target/$f")" == 0:444:1:8124 ]]
  [[ "$(sudo git hash-object "$target/$f")" == "$hash" ]]
done < <(git -C "$repo" ls-tree -r "$rev" -- src)
stage=verify-units
for u in "${units[@]}"; do
  f="/etc/systemd/system/$u"
  [[ "$(sudo stat -c '%u:%a:%h:%f' "$f")" == 0:644:1:81a4 ]]
  git -C "$repo" show "$rev:deploy/video/$u" |
    sed -e "s|/opt/smm-video-delegated-intake|$target|g" \
        -e "s|/opt/smm-video-cleanup|$target|g" \
        -e "s|/opt/smm-video-auto-dispatch|$target|g" | sudo cmp -s - "$f"
  probe="$u"
  if [[ "$u" == *@.service ]]; then probe="${u%@.service}@preflight.service"; fi
  [[ "$(systemctl show "$probe" -p FragmentPath --value)" == "$f" ]]
  [[ -z "$(systemctl show "$probe" -p DropInPaths --value)" ]]
done
for u in "${starts[@]}" smm-video-intake.socket; do
  [[ "$(systemctl is-active "$u" || true)" == inactive && "$(systemctl is-enabled "$u" || true)" == disabled ]]
done
[[ -z "$(systemctl list-units --plain --no-legend --state=active,activating,deactivating 'smm-video-delegated-intake@*.service' 'smm-video-cleanup@*.service' 'smm-video-decoder@*.service' 'smm-video-intake@*.service' smm-video-auto-dispatch.service)" ]]
for u in smm-video-status smm-video-preview; do
  systemctl is-active --quiet "$u.socket"
  [[ "$(stat -c '%u:%a:%F' "/run/$u.sock")" == "$(id -u):600:socket" ]]
done
for f in "$authority/delegated-receive.json" "$authority/delegated-cleanup.json" "$authority/auto-dispatch.enabled" \
  "$config/video-receive-key.der" "$config/video-cleanup-key.der" "$config/video-publication.json" \
  /run/smm-video-delegated-intake.sock /run/smm-video-cleanup.sock /run/smm-video-decoder.sock; do absent "$f"; done
policy_new=0
stage=existing-receive-policy
if absent "$config/routine-video.json"; then policy_new=1; else
  "$node" --experimental-strip-types --input-type=module - "$release" "$config" <<'JS'
import {pathToFileURL} from 'node:url';
const {readVideoPolicyCandidate}=await import(pathToFileURL(process.argv[2]+'/src/runtime/routine-video-policy.ts').href);
const p=await readVideoPolicyCandidate(process.argv[3]);
if(!p.ingestionEnabled)throw Error('existing receive policy disabled; explicit review required');
console.log('VIDEO_ROUTINE_EXISTING_POLICY_PRESERVED');
JS
fi
stage=readonly-baseline
metadata(){
  curl --silent --show-error --fail --max-time 8 -H 'Host: social.kairoseth.com' http://127.0.0.1:18081/.well-known/oauth-protected-resource/mcp
}
anonymous(){
  curl --silent --show-error --max-time 8 -o /dev/null -w '%{http_code}' \
    -H 'Host: social.kairoseth.com' -H 'Content-Type: application/json' \
    -X POST --data '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}' http://127.0.0.1:18081/mcp
}
a=$(mktemp -d "$state/activation.XXXXXXXX")
metadata > "$a/metadata-before.json"
cmp -s "$a/metadata-before.json" "$state/metadata-after.json"
[[ "$(anonymous)" == 401 ]]
slot=$("$node" --experimental-strip-types --input-type=module - "$release" <<'JS'
import {pathToFileURL} from 'node:url';
const {requestInstalledVideoStatusCandidate}=await import(pathToFileURL(process.argv[2]+'/src/runtime/video-status-transport.ts').href);
const r=await requestInstalledVideoStatusCandidate();
if(!['idle','validated'].includes(r.state)||r.ingestionEnabled||r.publicationEnabled)process.exit(1);
console.log(r.state);
JS
)
echo "VIDEO_ROUTINE_EXISTING_SLOT_STATE=$slot"
echo VIDEO_ROUTINE_STAGED_INTEGRITY_OK
stage=provision-lock
provision=/run/lock/smm-video-decoder-provision
sudo mkdir -m 0700 "$provision"
printf '%s\n' "$drop" > "$a/drop-path"
printf '%s\n' "$base" > "$a/previous-working-directory"
printf '%s\n' "$pid" > "$a/previous-pid"
printf '%s\n' "$policy_new" > "$a/policy-new"
cat > "$a/expected.conf" <<EOF
[Service]
WorkingDirectory=$release
ExecStart=
ExecStart=$node --experimental-strip-types $release/src/runtime/public-connection.ts $config $ca --multimedia-video-routine-cleanup
EOF
created=()
started=()
enabled=()
override=0
restart=0
success=0
rollback(){
  local rc=$?
  trap - EXIT
  if [[ "$success" != 1 ]]; then
    echo "VIDEO_ROUTINE_ACTIVATION_FAILED_AT=$stage RC=$rc" >&2
    if [[ "$override" == 1 ]]; then
      if [[ -L "$drop" ]] || ! cmp -s "$a/expected.conf" "$drop"; then echo VIDEO_ROUTINE_ROLLBACK_CONFLICT >&2; exit 1; fi
      rm -- "$drop" || exit 1
      systemctl --user daemon-reload || exit 1
      if [[ "$restart" == 1 ]]; then systemctl --user restart "$svc" || exit 1; fi
      [[ "$(systemctl --user show "$svc" -p WorkingDirectory --value)" == "$base" ]] || exit 1
    fi
    for u in "${enabled[@]}"; do sudo systemctl disable "$u" >/dev/null || exit 1; done
    if (("${#started[@]}")); then
      sudo systemctl stop smm-video-auto-dispatch.timer smm-video-auto-dispatch.service smm-video-delegated-intake.socket smm-video-cleanup.socket smm-video-decoder.socket || exit 1
      instances=$(systemctl list-units --plain --no-legend --state=active,activating,deactivating 'smm-video-delegated-intake@*.service' 'smm-video-cleanup@*.service' 'smm-video-decoder@*.service')
      while read -r name rest; do
        if [[ -n "$name" ]]; then sudo systemctl stop "$name" || exit 1; fi
      done <<< "$instances"
    fi
    for f in "${created[@]}"; do
      expected=$(awk -v path="$f" '$2==path {print $1}' "$a/created.sha256")
      [[ -n "$expected" && "$(sudo sha256sum "$f" | cut -d' ' -f1)" == "$expected" ]] && sudo test ! -L "$f" || { echo VIDEO_ROUTINE_ROLLBACK_CONFLICT >&2; exit 1; }
      sudo rm -- "$f" || exit 1
    done
    echo VIDEO_ROUTINE_ROLLBACK_COMPLETE
  fi
  sudo rmdir "$provision" || exit 1
  echo "ACTIVATION_STATE=$a"
  exit "$rc"
}
trap rollback EXIT
touch "$a/created.sha256"
record_created(){
  created+=("$1")
  sudo sha256sum "$1" >> "$a/created.sha256"
}
stage=generate-authority
# Exclusive key creation, separate public pins; no key bytes in output.
"$node" --input-type=module - "$config" "$a" <<'JS'
import {generateKeyPairSync,randomBytes} from 'node:crypto';
import {openSync,writeFileSync,fsyncSync,closeSync,unlinkSync} from 'node:fs';
import {join} from 'node:path';
const [config,dir]=process.argv.slice(2),made=[];
function write(path,bytes){
 const fd=openSync(path,'wx',0o600);made.push(path);
 try{writeFileSync(fd,bytes);fsyncSync(fd);}finally{closeSync(fd);}
}
try{
 for(const [name,mode] of [['receive','delegated-receive-only'],['cleanup','discard-validated-only']]){
  const k=generateKeyPairSync('ed25519'),bytes=k.privateKey.export({format:'der',type:'pkcs8'});
  try{write(join(config,'video-'+name+'-key.der'),bytes);}finally{bytes.fill(0);}
  write(join(dir,name+'.json'),JSON.stringify({version:1,mode,epoch:randomBytes(32).toString('hex'),publicKey:k.publicKey.export({format:'der',type:'spki'}).toString('base64')})+'\n');
 }
 const fd=openSync(config,'r');try{fsyncSync(fd);}finally{closeSync(fd);}
}catch(e){for(const p of made.reverse())unlinkSync(p);throw e;}
JS
record_created "$config/video-receive-key.der"
record_created "$config/video-cleanup-key.der"
for name in receive cleanup; do
  f="$authority/delegated-$name.json"
  absent "$f"
  sudo install -o root -g root -m 0444 "$a/$name.json" "$f"
  record_created "$f"
done
if [[ "$policy_new" == 1 ]]; then
  "$node" --input-type=module - "$config/routine-video.json" <<'JS'
import {randomBytes} from 'node:crypto';
import {writeFileSync} from 'node:fs';
writeFileSync(process.argv[2],JSON.stringify({mode:'owner-confirmed-video-v1',epoch:randomBytes(32).toString('hex'),host:'oaisdmntprnortheu.blob.core.windows.net',ingestionEnabled:true})+'\n',{flag:'wx',mode:0o600});
JS
  record_created "$config/routine-video.json"
fi
stage=verify-authority
"$node" --experimental-strip-types --input-type=module - "$release" "$config" <<'JS'
import {pathToFileURL} from 'node:url';
import {createPublicKey} from 'node:crypto';
const [release,config]=process.argv.slice(2);
const d=await import(pathToFileURL(release+'/src/runtime/video-receive-delegation.ts').href);
const r=await d.readInstalledVideoReceiveTrustCandidate(),c=await d.readInstalledVideoCleanupTrustCandidate();
const rk=await d.readInstalledVideoReceiveSigningKeyCandidate(config),ck=await d.readInstalledVideoCleanupSigningKeyCandidate(config);
const pub=k=>createPublicKey(k).export({format:'der',type:'spki'}).toString('base64');
if(r.trust.publicKey!==pub(rk)||c.trust.publicKey!==pub(ck)||pub(rk)===pub(ck)||r.trust.epoch===c.trust.epoch)throw Error('authority mismatch');
console.log('VIDEO_ROUTINE_DISTINCT_KEYS_VERIFIED');
JS
stage=start-sockets
for u in smm-video-decoder.socket smm-video-delegated-intake.socket smm-video-cleanup.socket; do
  started+=("$u")
  sudo systemctl start "$u"
  systemctl is-active --quiet "$u"
done
for u in smm-video-delegated-intake smm-video-cleanup; do
  [[ "$(stat -c '%u:%a:%F' "/run/$u.sock")" == "$(id -u):600:socket" ]]
done
[[ "$(sudo stat -c '%u:%a:%F' /run/smm-video-decoder.sock)" == "$(id -u smm-video-broker):600:socket" ]]
stage=readonly-broker-probe
if [[ "$slot" == validated ]]; then
  "$node" --experimental-strip-types --input-type=module - "$release" <<'JS'
import {pathToFileURL} from 'node:url';
const {requestInstalledVideoCleanup}=await import(pathToFileURL(process.argv[2]+'/src/runtime/video-cleanup-transport.ts').href);
const r=await requestInstalledVideoCleanup(null,AbortSignal.timeout(35000));
if(r.state!=='validated'||r.publicationEnabled!==false)throw Error('cleanup read-only probe failed');
console.log('VIDEO_ROUTINE_CLEANUP_PLAN_READONLY_OK');
JS
fi
stage=enable-decoder-dispatch
absent "$authority/auto-dispatch.enabled"
sudo install -o root -g root -m 0444 /dev/null "$authority/auto-dispatch.enabled"
record_created "$authority/auto-dispatch.enabled"
started+=(smm-video-auto-dispatch.timer)
sudo systemctl start smm-video-auto-dispatch.timer
systemctl is-active --quiet smm-video-auto-dispatch.timer
stage=activate-gateway
[[ "$(systemctl --user show "$svc" -p MainPID --value)" == "$pid" && "$(systemctl --user show "$svc" -p DropInPaths --value)" == "$dropins" ]]
absent "$drop"
( set -o noclobber; cat "$a/expected.conf" > "$drop" )
override=1
systemctl --user daemon-reload
[[ "$(systemctl --user show "$svc" -p WorkingDirectory --value)" == "$release" ]]
restart=1
systemctl --user restart "$svc"
stage=verify-gateway
for i in {1..30}; do
  if metadata > "$a/metadata-after.json" 2>/dev/null; then break; fi
  sleep 1
done
systemctl --user is-active --quiet "$svc"
cmp -s "$a/metadata-before.json" "$a/metadata-after.json"
[[ "$(anonymous)" == 401 ]]
newpid=$(systemctl --user show "$svc" -p MainPID --value)
mapfile -d '' -t live < "/proc/$newpid/cmdline"
[[ "${#live[@]}" == 6 && "${live[0]}" == "$node" && "${live[5]}" == --multimedia-video-routine-cleanup ]]
absent "$config/video-publication.json"
stage=verify-owner-routes
for route in receive cleanup; do
  url="http://127.0.0.1:18081/owner/video/$route/review?planId=12345678-1234-4234-8234-123456789abc"
  curl --silent --show-error --fail --max-time 10 -H 'Host: social.kairoseth.com' "$url" > "$a/$route-login.html"
  grep -Fq "action=\"/owner/video/$route/login\"" "$a/$route-login.html"
done
echo VIDEO_ROUTINE_OWNER_ROUTES_OK
stage=persist-services
for u in "${starts[@]}"; do
  enabled+=("$u")
  sudo systemctl enable "$u" >/dev/null
  systemctl is-active --quiet "$u"
  [[ "$(systemctl is-enabled "$u")" == enabled ]]
done
stage=record
printf '%s\n' ROUTINE_ACTIVE_PUBLICATION_DISABLED > "$a/state"
printf '%s\n' "$a" > "$state/activation-state"
printf '%s\n' ROUTINE_ACTIVE_PUBLICATION_DISABLED > "$state/state"
success=1
echo VIDEO_ROUTINE_ACTIVATED
echo VIDEO_PUBLICATION_DISABLED
echo OAUTH_METADATA_UNCHANGED
echo NO_REAL_VIDEO_TRANSFER
echo NO_FILE_DELETION
echo NO_PUBLICATION
