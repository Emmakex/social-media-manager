#!/usr/bin/env bash
# Copyright (c) 2026 Eduardo Yauri. All rights reserved.
# Recovery only for the exact failed disabled stage; no real media or approval.
set -Eeuo pipefail
umask 077
export LC_ALL=C SYSTEMD_PAGER=cat
[[ "$(id -un)" == ubuntu && "$(hostname -s)" == kairoseth-devops-01 && "$#" == 0 ]]
repo="$(git rev-parse --show-toplevel)"
rev="$(git -C "$repo" rev-parse HEAD)"
old=17e606077a55f45459a06dde680a241aad22b156
account=smm-video-broker
state=/var/lib/smm-video-broker
capacity=/var/lib/smm-video-capacity
base=/opt/smm-video-intake
authority=/etc/smm-video-intake
provision=/run/lock/smm-video-decoder-provision
claim="$provision/intake-recovery"
lock="$capacity/locks/broker.lock"
svc=smm-public-connection.service
socket=smm-video-intake.socket
unit=smm-video-intake@.service
probe=smm-video-intake-recovery-probe.service
guard=src/runtime/video-installed-storage.ts
stage=preflight
probe_created=0
scratch=""
complete=0
sudo -v
[[ "$(sudo stat -c '%u:%a:%F' "$provision")" == '0:700:directory' ]]
[[ "$(sudo realpath -e "$provision")" == "$provision" ]]
sudo mkdir -m 0700 "$claim"
cleanup(){
  local rc=$?
  trap - EXIT
  if [[ "$rc" != 0 ]]; then printf 'VIDEO_INTAKE_RECOVERY_FAILED_AT=%s RC=%s\n' "$stage" "$rc" >&2; fi
  if [[ "$probe_created" == 1 ]]; then
    sudo systemctl stop "$probe" || exit 1
    [[ -z "$(sudo systemctl list-units --plain --no-legend --state=active,activating,deactivating "$probe")" ]] || exit 1
    sudo rm -- "/run/systemd/system/$probe"
    sudo systemctl daemon-reload
  fi
  if [[ -n "$scratch" ]]; then rm -rf -- "$scratch"; fi
  sudo rmdir "$claim"
  if [[ "$complete" == 1 ]]; then sudo rmdir "$provision"; else echo VIDEO_INTAKE_RECOVERY_LOCK_RETAINED >&2; fi
  exit "$rc"
}
trap cleanup EXIT
uid="$(id -u "$account")"
[[ "$uid" != 0 && "$uid" != 65534 && "$uid" != "$(id -u)" ]]
[[ "$(systemctl --user is-active "$svc")" == active ]]
[[ "$(systemctl is-active smm-video-status.socket)" == active ]]
for p in "$socket" smm-video-decoder.socket; do
  [[ "$(systemctl is-active "$p" || true)" == inactive ]]
  [[ "$(systemctl is-enabled "$p" || true)" == disabled ]]
done
[[ -z "$(sudo systemctl list-units --plain --no-legend --state=active,activating,deactivating 'smm-video-intake@*.service' 'smm-video-decoder@*.service' smm-video-intake-stage-probe.service "$probe")" ]]
for p in /run/smm-video-intake.sock /run/systemd/system/smm-video-intake-stage-probe.service "/run/systemd/system/$probe" "$base/revision"; do
  sudo test ! -e "$p"; sudo test ! -L "$p"
done
for p in "$base" "$authority"; do
  [[ "$(sudo realpath -e "$p")" == "$p" ]]
  [[ "$(sudo stat -c '%u:%a:%F' "$p")" == '0:755:directory' ]]
done
[[ -z "$(sudo find "$authority" -mindepth 1 -maxdepth 1 -print -quit)" ]]
[[ -z "$(sudo find "$state/input" -mindepth 1 -maxdepth 1 -print -quit)" ]]
[[ "$(sudo find "$state" -mindepth 1 -maxdepth 1 -printf '%f\n' | sort)" == "$(printf '%s\n' input video-jobs.sqlite video-intake-admissions.sqlite | sort)" ]]
[[ "$(sudo cat "$capacity/revision")" == 7dad29ddd7864c6c4767f3f6da2e4a3c3740ebf2 ]]
mountunit="$(systemd-escape --path --suffix=mount "$state/input")"
[[ "$(systemctl is-active "$mountunit")" == active ]]
[[ "$(systemctl is-enabled "$mountunit")" == enabled ]]
for p in video-jobs.sqlite video-intake-admissions.sqlite; do
  [[ "$(sudo stat -c '%u:%a:%h:%F' "$state/$p")" == "$uid:600:1:regular file" ]]
done
sudo -u "$account" -- /usr/bin/flock -n -E 75 "$lock" /usr/bin/python3 - "$state" <<'PY'
import sqlite3,sys
from pathlib import Path
p=Path(sys.argv[1])
for name,table in [('video-jobs.sqlite','video_job'),('video-intake-admissions.sqlite','intake_admission')]:
    with sqlite3.connect('file:'+str(p/name)+'?mode=ro',uri=True) as db:
        assert db.execute('PRAGMA quick_check').fetchall()==[('ok',)]
        assert db.execute('SELECT count(*) FROM '+table).fetchone()==(0,)
PY
pid="$(systemctl --user show "$svc" -p MainPID --value)"
[[ "$pid" =~ ^[1-9][0-9]*$ ]]
db_before="$(sudo sha256sum "$state/video-jobs.sqlite" "$state/video-intake-admissions.sqlite")"
stage=verify-pinned-artifacts
for p in src/runtime/video-intake-service.ts src/runtime/video-intake-stage-probe.ts \
  src/runtime/video-intake-approval.ts src/runtime/video-intake-admissions.ts \
  src/runtime/video-intake-handler.ts src/runtime/video-intake-frame.ts \
  src/runtime/video-private-intake.ts "$guard" \
  src/runtime/video-job-journal.ts src/runtime/video-worker-contract.ts \
  src/providers/chatgpt-video-stage.ts src/providers/linkedin-rest-video-contract.ts; do
  [[ "$(sudo realpath -e "$base/$p")" == "$base/$p" ]]
  [[ "$(sudo stat -c '%u:%a:%h:%F' "$base/$p")" == '0:444:1:regular file' ]]
  if [[ "$p" == "$guard" ]]; then
    if ! git -C "$repo" show "$old:$p" | sudo cmp -s - "$base/$p"; then
      git -C "$repo" show "$rev:$p" | sudo cmp -s - "$base/$p"
    fi
  else
    git -C "$repo" show "$old:$p" | sudo cmp -s - "$base/$p"
    git -C "$repo" show "$rev:$p" | sudo cmp -s - "$base/$p"
  fi
done
[[ "$(sudo stat -c '%u:%a:%h:%F' "$base/package.json")" == '0:444:1:regular file' ]]
printf '%s\n' '{"type":"module"}' | sudo cmp -s - "$base/package.json"
for p in "$socket" "$unit"; do
  [[ "$(sudo realpath -e "/etc/systemd/system/$p")" == "/etc/systemd/system/$p" ]]
  git -C "$repo" show "$old:deploy/video/$p" | sudo cmp -s - "/etc/systemd/system/$p"
  git -C "$repo" show "$rev:deploy/video/$p" | sudo cmp -s - "/etc/systemd/system/$p"
done
[[ "$(systemctl show smm-video-intake@recovery-check.service -p FragmentPath --value)" == "/etc/systemd/system/$unit" ]]
[[ -z "$(systemctl show smm-video-intake@recovery-check.service -p DropInPaths --value)" ]]
echo VIDEO_INTAKE_PARTIAL_STAGE_VERIFIED
stage=replace-guard
scratch="$(mktemp -d)"
git -C "$repo" show "$rev:$guard" > "$scratch/guard.ts"
# Atomic same-directory replacement; no other installed code is modified.
sudo test ! -e "$base/$guard.recovery-new"
sudo test ! -L "$base/$guard.recovery-new"
sudo install -m 0444 "$scratch/guard.ts" "$base/$guard.recovery-new"
sudo mv -T -- "$base/$guard.recovery-new" "$base/$guard"
sudo cmp -s "$scratch/guard.ts" "$base/$guard"
stage=namespace-probe
git -C "$repo" show "$rev:deploy/video/$unit" > "$scratch/$unit"
sed -e 's|video-intake-service.ts$|video-intake-stage-probe.ts|' \
  -e 's/^Type=exec$/Type=oneshot\nRemainAfterExit=yes/' \
  -e 's/^RuntimeMaxSec=125s$/TimeoutStartSec=30s/' \
  -e 's/^StandardInput=socket$/StandardInput=null/' \
  -e 's/^StandardOutput=socket$/StandardOutput=journal/' \
  "$scratch/$unit" > "$scratch/$probe"
sudo install -m 0644 "$scratch/$probe" "/run/systemd/system/$probe"
probe_created=1
sudo systemctl daemon-reload
[[ -z "$(systemctl show "$probe" -p DropInPaths --value)" ]]
if ! sudo systemctl start "$probe"; then
  sudo systemctl show "$probe" -p Result -p ExecMainStatus >&2 || true
  sudo journalctl -u "$probe" -b --no-pager -n 40 -o cat >&2 || true
  exit 1
fi
[[ "$(systemctl show "$probe" -p SubState --value)" == exited ]]
[[ "$(systemctl show "$probe" -p Result --value)" == success ]]
[[ "$(systemctl show "$probe" -p ExecMainStatus --value)" == 0 ]]
invocation="$(systemctl show "$probe" -p InvocationID --value)"
[[ "$invocation" =~ ^[a-f0-9]{32}$ ]]
sudo journalctl "_SYSTEMD_INVOCATION_ID=$invocation" --no-pager -o cat | grep -Fx VIDEO_INTAKE_WRITER_NAMESPACE_OK
sudo systemctl stop "$probe"
sudo rm -- "/run/systemd/system/$probe"
probe_created=0
sudo systemctl daemon-reload
stage=verify
[[ "$(sudo sha256sum "$state/video-jobs.sqlite" "$state/video-intake-admissions.sqlite")" == "$db_before" ]]
[[ "$(systemctl --user show "$svc" -p MainPID --value)" == "$pid" ]]
[[ "$(systemctl is-active smm-video-status.socket)" == active ]]
for p in "$socket" smm-video-decoder.socket; do
  [[ "$(systemctl is-active "$p" || true)" == inactive ]]
  [[ "$(systemctl is-enabled "$p" || true)" == disabled ]]
done
sudo test ! -e /run/smm-video-intake.sock
[[ -z "$(sudo find "$authority" -mindepth 1 -maxdepth 1 -print -quit)" ]]
[[ -z "$(sudo find "$state/input" -mindepth 1 -maxdepth 1 -print -quit)" ]]
printf '%s\n' "$rev" | sudo tee "$base/revision" >/dev/null
sudo chmod 0444 "$base/revision"
complete=1
echo VIDEO_INTAKE_SERVICE_STAGED_DISABLED
echo VIDEO_INTAKE_RECOVERY_COMPLETE
echo VIDEO_INTAKE_PRODUCTION_JOURNALS_UNCHANGED
echo NO_GATEWAY_CHANGE
echo NO_APPROVAL_PROVISIONED
echo NO_REAL_VIDEO_TRANSFER
echo NO_PUBLICATION
