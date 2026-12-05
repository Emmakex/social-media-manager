#!/usr/bin/env bash
# Copyright (c) 2026 Eduardo Yauri. All rights reserved.
# Exact runtime from CI 47556721191. Preserve the existing publication mode and gate.
set -Eeuo pipefail
umask 077
export LC_ALL=C
test "$(id -u)" != 0
test "$#" = 1
SMOKE="$(realpath "$1")"
test -f "$SMOKE"
REF=c61212c77c9d166a28de8503837b850bb715e547
OLD=d11383759ae2ee13ead4abbea107c2d2bf79d299
SOURCE="$HOME/smm-publication-release-phase8"
RELEASE="$HOME/smm-oauth-compatibility-c61212c"
CONFIG="$HOME/.smm-public-connection"
CA="$HOME/.smm-private-staging/tls.crt"
UNIT=smm-public-connection.service
DIR="$HOME/.config/systemd/user/$UNIT.d"
DROP="$DIR/zzzz-oauth-compatibility.conf"
WORK="$(mktemp -d)"
CREATED=0
DROP_CREATED=0
RESTARTED=0
COMMITTED=0
cleanup(){
  local rc=$?
  trap - EXIT INT TERM
  set +e
  if [ "$COMMITTED" = 0 ]; then
    if [ "$DROP_CREATED" = 1 ]; then
      rm -f -- "$DROP"
      systemctl --user daemon-reload || rc=1
      if [ "$RESTARTED" = 1 ]; then
        if systemctl --user restart "$UNIT" && systemctl --user is-active --quiet "$UNIT"; then
          echo ORIGINAL_GATEWAY_RESTARTED
        else
          echo ORIGINAL_GATEWAY_REQUIRES_REVIEW
          rc=1
        fi
      fi
    fi
    if [ "$CREATED" = 1 ]; then
      echo CANDIDATE_RELEASE_RETAINED_FOR_REVIEW
    fi
  fi
  rm -rf -- "$WORK"
  exit "$rc"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
systemctl --user is-active --quiet "$UNIT"
test "$(git -C "$SOURCE" rev-parse HEAD)" = "$OLD"
test "$(systemctl --user show "$UNIT" -p WorkingDirectory --value)" = "$SOURCE"
test ! -e "$RELEASE" && test ! -L "$RELEASE"
test ! -e "$DROP" && test ! -L "$DROP"
test ! -e "$CONFIG/media-ingestion.json" && test ! -L "$CONFIG/media-ingestion.json"
test ! -e "$CONFIG/file-probe-download.json" && test ! -L "$CONFIG/file-probe-download.json"
test -f "$CA"
python3 - "$UNIT" "$SOURCE" "$CONFIG" "$CA" <<'PY'
import os,sys,subprocess
unit,source,config,ca=sys.argv[1:]
pid=int(subprocess.check_output(["systemctl","--user","show",unit,"-p","MainPID","--value"]))
with open("/proc/"+str(pid)+"/cmdline","rb") as f:args=f.read().rstrip(b"\0").decode().split("\0")
assert args==["/usr/bin/node","--experimental-strip-types",source+"/src/runtime/public-connection.ts",config,ca,"--publication"],"unexpected running service"
print("EXACT_PREVIOUS_GATEWAY_OK")
PY
git -C "$SOURCE" cat-file -e "$REF^{commit}"
mkdir -m 700 "$RELEASE"
CREATED=1
git -C "$SOURCE" archive "$REF" | tar -xf - -C "$RELEASE"
cd "$RELEASE"
/usr/bin/node --version
npm ci --ignore-scripts --no-audit --no-fund
npm run typecheck
/usr/bin/node --experimental-strip-types --test test/retained-media-grant.test.ts test/media-oauth-policy.test.ts test/media-oauth-sdk.integration.ts test/media-public-mode.integration.ts
echo TARGET_HOST_REGRESSION_OK
# Run a candidate instance in status-only mode on an ephemeral port. No publication DB or media runtime.
python3 - "$CONFIG" "$CA" "$SMOKE" <<'PY'
import subprocess,sys,select
config,ca,smoke=sys.argv[1:]
code="""import {startPublicConnection} from './src/runtime/public-connection.ts';
const app=await startPublicConnection(process.argv[1],process.argv[2],0,'status');
console.log(app.port);
process.on('SIGTERM',()=>void app.close());"""
p=subprocess.Popen(["/usr/bin/node","--experimental-strip-types","--input-type=module","-e",code,config,ca],stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,text=True)
try:
    assert select.select([p.stdout],[],[],20)[0],"candidate startup deadline"
    port=int(p.stdout.readline().strip())
    assert 1<=port<=65535
    subprocess.run(["python3","-B",smoke,str(port)],check=True,timeout=100)
finally:
    if p.poll() is None:
        p.terminate()
        try:p.wait(timeout=10)
        except subprocess.TimeoutExpired:p.kill();p.wait()
PY
echo ISOLATED_REAL_OAUTH_OK
printf 'Confirm no publication is in flight. Type ACTIVATE OAUTH COMPATIBILITY: '
read -r CONFIRM
test "$CONFIRM" = "ACTIVATE OAUTH COMPATIBILITY"
test ! -e "$CONFIG/media-ingestion.json" && test ! -L "$CONFIG/media-ingestion.json"
test ! -e "$DROP" && test ! -L "$DROP"
mkdir -p "$DIR"
( set -o noclobber; cat > "$DROP" <<EOF
[Service]
WorkingDirectory=$RELEASE
ExecStart=
ExecStart=/usr/bin/node --experimental-strip-types $RELEASE/src/runtime/public-connection.ts $CONFIG $CA --publication
EOF
)
DROP_CREATED=1
systemctl --user daemon-reload
test "$(systemctl --user show "$UNIT" -p WorkingDirectory --value)" = "$RELEASE"
systemctl --user show "$UNIT" -p ExecStart --value --no-pager | grep -Fq "$RELEASE/src/runtime/public-connection.ts"
RESTARTED=1
systemctl --user restart "$UNIT"
for n in $(seq 1 30); do
  if systemctl --user is-active --quiet "$UNIT" && curl --noproxy '*' -fsS --max-time 3 -H 'Host: social.kairoseth.com' http://127.0.0.1:18081/.well-known/oauth-authorization-server/realms/smm >/dev/null; then break; fi
  sleep 1
done
systemctl --user is-active --quiet "$UNIT"
python3 - "$UNIT" "$RELEASE" "$CONFIG" "$CA" <<'PY'
import sys,subprocess
unit,release,config,ca=sys.argv[1:]
pid=int(subprocess.check_output(["systemctl","--user","show",unit,"-p","MainPID","--value"]))
with open("/proc/"+str(pid)+"/cmdline","rb") as f:args=f.read().rstrip(b"\0").decode().split("\0")
assert args==["/usr/bin/node","--experimental-strip-types",release+"/src/runtime/public-connection.ts",config,ca,"--publication"]
print("EXACT_COMPATIBLE_PUBLICATION_MODE_OK")
PY
python3 -B "$SMOKE" 18081
for P in /.well-known/oauth-protected-resource/mcp /.well-known/oauth-authorization-server/realms/smm /realms/smm/.well-known/openid-configuration; do
  curl --noproxy '*' --proto '=https' -fsS --max-time 10 "https://social.kairoseth.com$P" >/dev/null
done
test ! -e "$CONFIG/media-ingestion.json" && test ! -L "$CONFIG/media-ingestion.json"
COMMITTED=1
echo SMM_OAUTH_COMPATIBILITY_ACTIVE
echo EXISTING_PUBLICATION_MODE_PRESERVED
echo MEDIA_RECEIVE_GATE_CLOSED
echo NO_KEYCLOAK_CHANGE
echo NO_PUBLICATION_EXECUTED
