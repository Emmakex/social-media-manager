#!/usr/bin/env bash
# Copyright (c) 2026 Eduardo Yauri. All rights reserved.
# Synthetic-only cross-UID socket activation rehearsal. No production writer.
set -Eeuo pipefail
umask 077
export LC_ALL=C SYSTEMD_PAGER=cat
[[ "$(id -un)" == ubuntu && "$(hostname -s)" == kairoseth-devops-01 && "$#" == 0 ]]
repo="$(git rev-parse --show-toplevel)"
rev="$(git -C "$repo" rev-parse HEAD)"
account=smm-video-broker
state=/var/lib/smm-video-broker
capacity=/var/lib/smm-video-capacity
lock="$capacity/locks/broker.lock"
provision=/run/lock/smm-video-decoder-provision
svc=smm-public-connection.service
lab=""
unit=""
units=0
stage=preflight
sudo -v
sudo mkdir -m 0700 "$provision"
stop_lab(){
  sudo systemctl stop "$unit.socket" || return 1
  local instances name remaining
  instances="$(sudo systemctl list-units --plain --no-legend --state=active,activating,deactivating "$unit@*.service")" || return 1
  while read -r name _; do
    [[ -z "$name" ]] && continue
    [[ "$name" == "$unit@"*.service ]] || return 1
    sudo systemctl stop "$name" || return 1
  done <<< "$instances"
  remaining="$(sudo systemctl list-units --plain --no-legend --state=active,activating,deactivating "$unit.socket" "$unit@*.service")" || return 1
  [[ -z "$remaining" ]] && sudo test ! -e "$lab/peer.sock" && sudo test ! -L "$lab/peer.sock"
}
cleanup(){
  local rc=$?
  trap - EXIT
  if [[ "$rc" != 0 ]]; then printf 'VIDEO_CROSS_UID_FAILED_AT=%s RC=%s\n' "$stage" "$rc" >&2; fi
  if [[ "$units" == 1 ]]; then
    if ! stop_lab; then echo VIDEO_CROSS_UID_CLEANUP_BLOCKED >&2; exit 1; fi
    sudo rm -f -- "/run/systemd/system/$unit.socket" "/run/systemd/system/$unit@.service"
    sudo systemctl daemon-reload
  fi
  if [[ -n "$lab" ]]; then
    [[ "$lab" =~ ^/run/smm-vintake-lab\.[A-Za-z0-9]{8}$ ]] || exit 1
    sudo rm -rf -- "$lab"
  fi
  sudo rmdir "$provision"
  echo VIDEO_CROSS_UID_LAB_CLEANED
  exit "$rc"
}
trap cleanup EXIT
uid="$(id -u "$account")"
[[ "$uid" != 0 && "$uid" != 65534 && "$uid" != "$(id -u)" ]]
[[ "$(id -Gn "$account")" == "$account" ]]
[[ "$(systemctl --user is-active "$svc")" == active ]]
[[ "$(systemctl is-active smm-video-status.socket)" == active ]]
[[ "$(systemctl is-active smm-video-decoder.socket || true)" == inactive ]]
[[ "$(systemctl is-enabled smm-video-decoder.socket || true)" == disabled ]]
[[ "$(sudo cat "$capacity/revision")" == 7dad29ddd7864c6c4767f3f6da2e4a3c3740ebf2 ]]
mountunit="$(systemd-escape --path --suffix=mount "$state/input")"
[[ "$(systemctl is-active "$mountunit")" == active ]]
[[ "$(systemctl is-enabled "$mountunit")" == enabled ]]
[[ -z "$(sudo find "$state/input" -mindepth 1 -maxdepth 1 -print -quit)" ]]
db_before="$(sudo sha256sum "$state/video-jobs.sqlite" | cut -d' ' -f1)"
pid="$(systemctl --user show "$svc" -p MainPID --value)"
[[ "$pid" =~ ^[1-9][0-9]*$ ]]
stage=prepare
lab="$(sudo mktemp -d /run/smm-vintake-lab.XXXXXXXX)"
[[ "$lab" =~ ^/run/smm-vintake-lab\.[A-Za-z0-9]{8}$ ]]
sudo chmod 0711 "$lab"
sudo install -d -m 0755 "$lab/app" "$lab/authority"
sudo install -d -m 0700 -o "$account" -g "$account" "$lab/state" "$lab/state/input"
for p in src/runtime/video-intake-systemd-smoke.ts src/runtime/video-intake-approval.ts \
  src/runtime/video-intake-admissions.ts src/runtime/video-intake-handler.ts \
  src/runtime/video-intake-frame.ts src/runtime/video-private-intake.ts \
  src/runtime/video-installed-storage.ts src/runtime/video-job-journal.ts \
  src/runtime/video-worker-contract.ts src/providers/chatgpt-video-stage.ts \
  src/providers/linkedin-rest-video-contract.ts; do
  sudo install -d -m 0755 "$lab/app/$(dirname "$p")"
  git -C "$repo" show "$rev:$p" | sudo tee "$lab/app/$p" >/dev/null
  sudo chmod 0444 "$lab/app/$p"
  git -C "$repo" show "$rev:$p" | sudo cmp -s - "$lab/app/$p"
done
printf '%s\n' '{"type":"module"}' | sudo tee "$lab/app/package.json" >/dev/null
sudo chmod 0444 "$lab/app/package.json"
stage=installed-guard
sudo -u "$account" -- /usr/bin/flock -n -E 75 "$lock" /usr/bin/node --experimental-strip-types --input-type=module - "$lab" <<'JS'
import {pathToFileURL} from 'node:url';
const lab=process.argv[2];
const {inspectLockedVideoStorageCandidate}=await import(pathToFileURL(lab+'/app/src/runtime/video-installed-storage.ts').href);
await inspectLockedVideoStorageCandidate();
const {openVideoJobJournalCandidate}=await import(pathToFileURL(lab+'/app/src/runtime/video-job-journal.ts').href);
const j=await openVideoJobJournalCandidate(lab+'/state');j.close();
console.log('VIDEO_CROSS_UID_INSTALLED_GUARD_OK');
JS
stage=temporary-units
unit="smm-video-intake-lab-${lab##*.}"
[[ "$unit" =~ ^smm-video-intake-lab-[A-Za-z0-9]{8}$ ]]
for p in "/run/systemd/system/$unit.socket" "/run/systemd/system/$unit@.service"; do sudo test ! -e "$p"; sudo test ! -L "$p"; done
units=1
sudo tee "/run/systemd/system/$unit.socket" >/dev/null <<EOF
[Unit]
Description=Synthetic video intake cross-UID lab

[Socket]
ListenStream=$lab/peer.sock
Accept=yes
SocketUser=ubuntu
SocketGroup=root
SocketMode=0600
RemoveOnStop=yes
MaxConnections=1
Backlog=1
TriggerLimitIntervalSec=60s
TriggerLimitBurst=8
EOF
sudo tee "/run/systemd/system/$unit@.service" >/dev/null <<EOF
[Unit]
Description=Synthetic video intake worker
CollectMode=inactive-or-failed

[Service]
Type=exec
User=$account
Group=$account
WorkingDirectory=$lab/app
ExecStart=/usr/bin/flock -n -E 75 $lock /usr/bin/node --experimental-strip-types $lab/app/src/runtime/video-intake-systemd-smoke.ts $lab
StandardInput=socket
StandardOutput=socket
StandardError=journal
NoNewPrivileges=yes
CapabilityBoundingSet=
AmbientCapabilities=
PrivateNetwork=yes
RestrictAddressFamilies=AF_UNIX
PrivateDevices=yes
PrivateTmp=yes
ProtectSystem=strict
ProtectHome=yes
ReadWritePaths=$lab/state
ReadWritePaths=$lock
InaccessiblePaths=$state
ProtectKernelTunables=yes
ProtectKernelModules=yes
ProtectControlGroups=yes
RestrictSUIDSGID=yes
RestrictNamespaces=yes
LockPersonality=yes
SystemCallArchitectures=native
MemoryMax=128M
MemorySwapMax=0
TasksMax=24
CPUQuota=100%
RuntimeMaxSec=125s
TimeoutStopSec=5s
KillMode=control-group
Restart=no
UMask=0077
Environment=LANG=C LC_ALL=C
EOF
sudo systemctl daemon-reload
sudo systemctl start "$unit.socket"
[[ "$(sudo stat -c '%u:%a:%F' "$lab/peer.sock")" == "$(id -u):600:socket" ]]
stage=unauthorized-peer
sudo -u "$account" -- python3 - "$lab/peer.sock" <<'PY'
import socket,sys
s=socket.socket(socket.AF_UNIX)
try:
    s.connect(sys.argv[1])
except PermissionError:
    print('VIDEO_CROSS_UID_OTHER_UID_DENIED')
else:
    raise SystemExit('unexpected socket access')
finally:
    s.close()
PY
stage=approval
sudo python3 - "$lab/authority/video-intake-approval.json" <<'PY'
import hashlib,json,os,secrets,struct,sys,time
b=struct.pack('>I4s',16,b'ftyp')+b'\x07'*(149000-8)
now=int(time.time()*1000)
a=dict(version=1,purpose='receive-only',approvalId=secrets.token_hex(32),sha256=hashlib.sha256(b).hexdigest(),byteLength=len(b),issuedAt=now,expiresAt=now+120000)
fd=os.open(sys.argv[1],os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o444)
with os.fdopen(fd,'w') as f:
    os.fchmod(f.fileno(),0o444)
    json.dump(a,f,separators=(',',':'));f.flush();os.fsync(f.fileno())
PY
stage=synthetic-intake
python3 - "$lab/peer.sock" <<'PY'
import hashlib,json,socket,struct,sys
b=struct.pack('>I4s',16,b'ftyp')+b'\x07'*(149000-8)
h=json.dumps(dict(version=1,operation='receive',sha256=hashlib.sha256(b).hexdigest(),byteLength=len(b)),separators=(',',':')).encode()
with socket.socket(socket.AF_UNIX) as s:
    s.settimeout(120)
    s.connect(sys.argv[1]);s.sendall(struct.pack('>I',len(h))+h)
    s.sendall(b);s.shutdown(socket.SHUT_WR)
    r=b''
    while True:
        x=s.recv(4096)
        if not x:break
        r+=x
        assert len(r)<=4096
    assert r==b'{"version":1,"state":"queued","decoderVerified":false,"publicationEnabled":false}',repr(r)
print('VIDEO_CROSS_UID_RECEIPT_OK')
PY
stage=stop-worker
stop_lab
stage=verify-ledger
sudo python3 - "$lab" <<'PY'
import hashlib,json,sqlite3,sys
from pathlib import Path
p=Path(sys.argv[1])
a=json.loads((p/'authority/video-intake-approval.json').read_text())
b=(p/'state/input/source.mp4').read_bytes()
assert len(b)==a['byteLength'] and hashlib.sha256(b).hexdigest()==a['sha256']
with sqlite3.connect('file:'+str(p/'state/video-intake-admissions.sqlite')+'?mode=ro',uri=True) as db:
    assert db.execute('select approval_id,sha256,byte_length from intake_admission').fetchall()==[(a['approvalId'],a['sha256'],a['byteLength'])]
with sqlite3.connect('file:'+str(p/'state/video-jobs.sqlite')+'?mode=ro',uri=True) as db:
    assert db.execute('select state from video_job').fetchall()==[('queued',)]
print('VIDEO_CROSS_UID_DURABLE_ADMISSION_OK')
print('VIDEO_CROSS_UID_ORIGINAL_DIGEST_OK')
PY
stage=verify-production
[[ "$(systemctl --user show "$svc" -p MainPID --value)" == "$pid" ]]
[[ "$(systemctl is-active smm-video-status.socket)" == active ]]
[[ "$(systemctl is-active smm-video-decoder.socket || true)" == inactive ]]
[[ "$(systemctl is-active "$mountunit")" == active ]]
[[ -z "$(sudo find "$state/input" -mindepth 1 -maxdepth 1 -print -quit)" ]]
[[ "$(sudo sha256sum "$state/video-jobs.sqlite" | cut -d' ' -f1)" == "$db_before" ]]
echo VIDEO_CROSS_UID_PRODUCTION_UNCHANGED
echo NO_GATEWAY_CHANGE
echo NO_REAL_VIDEO_TRANSFER
echo NO_PUBLICATION
