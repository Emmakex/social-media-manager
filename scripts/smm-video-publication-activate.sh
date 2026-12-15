#!/usr/bin/env bash
# Copyright (c) 2026 Eduardo Yauri. All rights reserved.
# Enable the certified video publication capability, NOT any individual post.
# No provider requests, media transfer/deletion, journal changes or scope changes.
set -Eeuo pipefail
umask 077
export LC_ALL=C SYSTEMD_PAGER=cat
rev=499af2c3ed68cabc357887f10b0cbc4ca44f55f3
svc=smm-public-connection.service
config="$HOME/.smm-public-connection"
gate="$config/video-publication.json"
stage=arguments
trap 'rc=$?; echo "VIDEO_PUBLICATION_ACTIVATION_FAILED_AT=$stage RC=$rc" >&2' ERR
[[ "$(id -un)" == ubuntu && "$(hostname -s)" == kairoseth-devops-01 && "$#" == 1 ]]
state="$1"
[[ "$state" =~ ^/home/ubuntu/smm-video-routine-release\.[A-Za-z0-9]+$ && "$(realpath -e "$state")" == "$state" ]]
[[ "$(stat -c '%u:%a:%F' "$state")" == "$(id -u):700:directory" ]]
[[ "$(cat "$state/state")" == ROUTINE_ACTIVE_PUBLICATION_DISABLED ]]
[[ "$(cat "$state/certified-revision")" == "$rev" && "$(cat "$state/certified-ci")" == 49543140357 ]]
release="$state/release"
prior=$(cat "$state/activation-state")
[[ "$prior" == "$state"/activation.* && "$(realpath -e "$prior")" == "$prior" && "$(cat "$prior/state")" == ROUTINE_ACTIVE_PUBLICATION_DISABLED ]]
exec 9>"$HOME/.smm-video-routine-stage.lock"
flock -n 9
stage=gateway-baseline
systemctl --user is-active --quiet "$svc"
pid=$(systemctl --user show "$svc" -p MainPID --value)
[[ "$pid" =~ ^[1-9][0-9]*$ && "$(systemctl --user show "$svc" -p WorkingDirectory --value)" == "$release" && "$(readlink -f "/proc/$pid/cwd")" == "$release" ]]
[[ "$(git -C "$release" rev-parse HEAD)" == "$rev" ]]
git -C "$release" diff --quiet HEAD -- src package.json package-lock.json
[[ -z "$(git -C "$release" ls-files --others --exclude-standard -- src)" ]]
mapfile -d '' -t argv < "/proc/$pid/cmdline"
[[ "${#argv[@]}" == 6 && "${argv[1]}" == --experimental-strip-types && "${argv[3]}" == "$config" && "${argv[5]}" == --multimedia-video-routine-cleanup ]]
node="${argv[0]}"
ca="${argv[4]}"
[[ "$node" == "$HOME/"* && "$ca" == "$HOME/"* && -f "$ca" && "/proc/$pid/exe" -ef "$node" && "$(realpath -e "$node")" == "$node" ]]
[[ "$("$node" --version)" == v24.24.0 && "$(sha256sum "$node" | cut -d' ' -f1)" == "$(cat "$state/node-sha256")" ]]
[[ "$(stat -c '%u:%a:%F' "$config")" == "$(id -u):700:directory" ]]
[[ ! -e "$gate" && ! -L "$gate" ]]
prior_drop=$(cat "$prior/drop-path")
[[ "$prior_drop" == "$HOME/"* && -f "$prior_drop" && ! -L "$prior_drop" ]]
cmp -s "$prior/expected.conf" "$prior_drop"
dropins=$(systemctl --user show "$svc" -p DropInPaths --value)
[[ -n "$dropins" ]]
read -r -a existing <<< "$dropins"
last=""
for f in "${existing[@]}"; do
  [[ "$f" =~ ^/[A-Za-z0-9_./-]+\.conf$ ]]
  n=$(basename "$f")
  if [[ "$n" > "$last" ]]; then last="$n"; fi
done
[[ "$last" == "$(basename "$prior_drop")" && "${#last}" -lt 180 ]]
dropdir=$(dirname "$prior_drop")
[[ "$dropdir" == */"$svc.d" && "$(realpath -e "$dropdir")" == "$dropdir" && -w "$dropdir" ]]
drop="$dropdir/$last.video-publication.conf"
for f in "$node" "$ca" "$release" "$config" "$drop"; do [[ "$f" =~ ^/[A-Za-z0-9_./-]+$ ]]; done
[[ ! -e "$drop" && ! -L "$drop" ]]
stage=private-services
for u in smm-video-decoder.socket smm-video-delegated-intake.socket smm-video-cleanup.socket smm-video-auto-dispatch.timer smm-video-status.socket smm-video-preview.socket; do
  systemctl is-active --quiet "$u"
  [[ "$(systemctl is-enabled "$u")" == enabled ]]
done
[[ "$(systemctl is-active smm-video-intake.socket || true)" == inactive ]]
stage=legacy-duplicate-evidence
# Independently verify the existing Escenora submission journal and exact
# legacy key. The new store must reject an attempt for that same digest.
"$node" --experimental-strip-types --input-type=module - "$release" <<'JS'
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {lstat,readFile} from 'node:fs/promises';
const dir=process.argv[2],load=p=>import(pathToFileURL(dir+'/src/'+p).href);
const {readOwnerEnrollment}=await load('providers/linkedin-enrollment-reader.ts');
const {readCompletedVideoReceipt}=await load('runtime/video-owner-readiness.ts');
const {createVideoPostStore}=await load('storage/video-post-store.ts');
const home='/home/ubuntu',root=home+'/.smm-linkedin-video-attempts';
const e=await readOwnerEnrollment(home+'/.smm-linkedin-personal'),owner='urn:li:person:'+e.subject;
const r=await readCompletedVideoReceipt(home,owner);
if(r.sha256!=='cfea793ef51a216cc2e18ece0b63c63a5fa7e76acff6616f240fff2df2bb3e08'||r.byteLength!==149254193)throw Error('unexpected original');
const path=root+'/'+createHash('sha256').update(JSON.stringify(['video-post-once',owner,r.sha256])).digest('hex')+'.post.jsonl';
const st=await lstat(path);
if(!st.isFile()||st.uid!==process.getuid()||(st.mode&0o7777)!==0o600||st.nlink!==1||st.size<1||st.size>32768)throw Error('unsafe legacy journal');
const raw=await readFile(path,'utf8');
if(!raw.endsWith('\n'))throw Error('incomplete legacy journal');
const rows=raw.trimEnd().split('\n').map(l=>JSON.parse(l).data);
if(rows.length!==3||rows[0].stage!=='claimed'||rows[0].sha256!==r.sha256||rows[0].video!==r.video||rows[1].stage!=='post-started'||rows[2].stage!=='outcome'||rows[2].state!=='accepted'||rows[2].httpStatus!==201)throw Error('legacy receipt not accepted');
let denied=false;
try{await createVideoPostStore(root).unused({owner,sha256:r.sha256});}catch{denied=true;}
if(!denied)throw Error('legacy duplicate barrier absent');
console.log('VIDEO_LEGACY_DUPLICATE_BLOCK_VERIFIED');
JS
stage=baseline-status
metadata(){
  curl --silent --show-error --fail --max-time 8 -H 'Host: social.kairoseth.com' http://127.0.0.1:18081/.well-known/oauth-protected-resource/mcp
}
anonymous(){
  curl --silent --show-error --max-time 8 -o /dev/null -w '%{http_code}' \
    -H 'Host: social.kairoseth.com' -H 'Content-Type: application/json' \
    -X POST --data '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}' http://127.0.0.1:18081/mcp
}
slot(){
  "$node" --experimental-strip-types --input-type=module - "$release" <<'JS'
import {pathToFileURL} from 'node:url';
const {requestInstalledVideoStatusCandidate}=await import(pathToFileURL(process.argv[2]+'/src/runtime/video-status-transport.ts').href);
const r=await requestInstalledVideoStatusCandidate();
if(!['idle','validated'].includes(r.state)||r.publicationEnabled)throw Error('broker not quiescent');
console.log(r.state);
JS
}
before_slot=$(slot)
a=$(mktemp -d "$state/publication.XXXXXXXX")
metadata > "$a/metadata-before.json"
cmp -s "$a/metadata-before.json" "$prior/metadata-after.json"
[[ "$(anonymous)" == 401 ]]
printf '%s\n' "$drop" > "$a/drop-path"
printf '%s\n' "$gate" > "$a/gate-path"
printf '%s\n' "$release" > "$a/release-path"
cat > "$a/expected.conf" <<EOF
[Service]
WorkingDirectory=$release
ExecStart=
ExecStart=$node --experimental-strip-types $release/src/runtime/public-connection.ts $config $ca --multimedia-video-complete
EOF
# Generate a distinct epoch and timestamp. Old review evidence is not a grant.
"$node" --input-type=module - "$a/gate.json" <<'JS'
import {randomBytes} from 'node:crypto';
import {openSync,writeFileSync,fsyncSync,closeSync} from 'node:fs';
const fd=openSync(process.argv[2],'wx',0o600);
try{writeFileSync(fd,JSON.stringify({mode:'video-publication',epoch:randomBytes(32).toString('hex'),createdAfter:Date.now()})+'\n');fsyncSync(fd);}finally{closeSync(fd);}
JS
cat > "$a/rollback.sh" <<'ROLLBACK'
#!/usr/bin/env bash
set -Eeuo pipefail
umask 077
a="$1"
[[ ! -f "$a/committed" ]] || exit 0
drop=$(cat "$a/drop-path")
gate=$(cat "$a/gate-path")
svc=smm-public-connection.service
# Revoke gate first, then remove only exact activation files.
if [[ -e "$gate" || -L "$gate" ]]; then
  [[ ! -L "$gate" ]] && cmp -s "$gate" "$a/gate.json" || { echo VIDEO_PUBLICATION_ROLLBACK_CONFLICT >&2; exit 1; }
  rm -- "$gate"
fi
if [[ -e "$drop" || -L "$drop" ]]; then
  [[ ! -L "$drop" ]] && cmp -s "$drop" "$a/expected.conf" || { echo VIDEO_PUBLICATION_ROLLBACK_CONFLICT >&2; exit 1; }
  rm -- "$drop"
  systemctl --user daemon-reload
fi
if [[ -f "$a/restart-requested" ]]; then
  systemctl --user restart "$svc"
  systemctl --user is-active --quiet "$svc"
fi
echo VIDEO_PUBLICATION_ROLLBACK_COMPLETE
ROLLBACK
bash -n "$a/rollback.sh"
unit="smm-video-publication-rollback-$(date +%s)-$$"
armed=0
success=0
finish(){
  local rc=$?
  trap - EXIT
  if [[ "$success" != 1 && "$armed" == 1 ]]; then
    echo "VIDEO_PUBLICATION_ACTIVATION_FAILED_AT=$stage RC=$rc" >&2
    if /usr/bin/bash "$a/rollback.sh" "$a"; then
      systemctl --user stop "$unit.timer" || true
    else
      echo VIDEO_PUBLICATION_MANUAL_RECOVERY_REQUIRED >&2
    fi
  fi
  echo "PUBLICATION_ACTIVATION_STATE=$a"
  exit "$rc"
}
trap finish EXIT
stage=arm-rollback
systemd-run --user --quiet --on-active=10m --timer-property=AccuracySec=1s --unit="$unit" /usr/bin/bash "$a/rollback.sh" "$a"
armed=1
systemctl --user is-active --quiet "$unit.timer"
[[ "$(systemctl --user show "$svc" -p MainPID --value)" == "$pid" && "$(systemctl --user show "$svc" -p DropInPaths --value)" == "$dropins" ]]
[[ "$(slot)" == "$before_slot" && ! -e "$gate" && ! -L "$gate" && ! -e "$drop" && ! -L "$drop" ]]
stage=install-gate
( set -o noclobber; cat "$a/gate.json" > "$gate" )
[[ "$(stat -c '%u:%a:%h:%f' "$gate")" == "$(id -u):600:1:8180" ]]
( set -o noclobber; cat "$a/expected.conf" > "$drop" )
stage=restart-gateway
systemctl --user daemon-reload
[[ "$(systemctl --user show "$svc" -p WorkingDirectory --value)" == "$release" ]]
touch "$a/restart-requested"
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
[[ "${#live[@]}" == 6 && "${live[0]}" == "$node" && "${live[5]}" == --multimedia-video-complete ]]
[[ "$(slot)" == "$before_slot" ]]
cmp -s "$gate" "$a/gate.json"
stage=verify-owner-boundary
# An anonymous GET only presents login; it cannot approve or publish.
curl --silent --show-error --fail --max-time 10 -H 'Host: social.kairoseth.com' \
  'http://127.0.0.1:18081/owner/video/review?draftId=12345678-1234-4234-8234-123456789abc&planId=12345678-1234-4234-8234-123456789abd' > "$a/login.html"
grep -Fq 'action="/owner/video/login"' "$a/login.html"
stage=record
printf '%s\n' VIDEO_PUBLICATION_ENABLED_OWNER_APPROVAL_REQUIRED > "$a/state"
# Stop the watchdog only after successful checks; never mark an unverified run.
systemctl --user stop "$unit.timer"
touch "$a/committed"
success=1
printf '%s\n' "$a" > "$state/publication-activation-state"
printf '%s\n' ROUTINE_ACTIVE_PUBLICATION_ENABLED > "$state/state"
echo VIDEO_PUBLICATION_CAPABILITY_ENABLED
echo OWNER_APPROVAL_REQUIRED
echo OAUTH_METADATA_UNCHANGED
echo NO_MEDIA_TRANSFER
echo NO_FILE_DELETION
echo NO_PUBLICATION
