#!/usr/bin/env bash
# Copyright (c) 2026 Eduardo Yauri. All rights reserved.
# Fresh-only receive service staging. No socket activation or media authorization.
set -Eeuo pipefail
umask 077
export LC_ALL=C SYSTEMD_PAGER=cat
[[ "$(id -un)" == ubuntu && "$(hostname -s)" == kairoseth-devops-01 && "$#" == 0 ]]
repo="$(git rev-parse --show-toplevel)"
rev="$(git -C "$repo" rev-parse HEAD)"
account=smm-video-broker
state=/var/lib/smm-video-broker
capacity=/var/lib/smm-video-capacity
base=/opt/smm-video-intake
authority=/etc/smm-video-intake
lock="$capacity/locks/broker.lock"
provision=/run/lock/smm-video-decoder-provision
svc=smm-public-connection.service
socket=smm-video-intake.socket
unit=smm-video-intake@.service
probe=smm-video-intake-stage-probe.service
stage=preflight
changed=0
complete=0
probe_created=0
scratch=""
sudo -v
sudo mkdir -m 0700 "$provision"
cleanup(){
  local rc=$?
  trap - EXIT
  if [[ "$rc" != 0 ]]; then printf 'VIDEO_INTAKE_STAGE_FAILED_AT=%s RC=%s\n' "$stage" "$rc" >&2; fi
  if [[ "$probe_created" == 1 ]]; then
    sudo systemctl stop "$probe" || exit 1
    [[ -z "$(sudo systemctl list-units --plain --no-legend --state=active,activating,deactivating "$probe")" ]] || exit 1
    sudo rm -- "/run/systemd/system/$probe"
    sudo systemctl daemon-reload
  fi
  if [[ -n "$scratch" ]]; then rm -rf -- "$scratch"; fi
  if [[ "$changed" == 1 && "$complete" != 1 ]]; then
    echo VIDEO_INTAKE_STAGE_RECOVERY_REQUIRED >&2
    exit 1
  fi
  sudo rmdir "$provision"
  exit "$rc"
}
trap cleanup EXIT
uid="$(id -u "$account")"
[[ "$uid" != 0 && "$uid" != 65534 && "$uid" != "$(id -u)" ]]
[[ "$(id -Gn "$account")" == "$account" ]]
[[ "$(getent passwd "$account" | cut -d: -f6-7)" == /nonexistent:/usr/sbin/nologin ]]
[[ "$(sudo passwd -S "$account" | awk '{print $2}')" == L ]]
[[ "$(systemctl --user is-active "$svc")" == active ]]
[[ "$(systemctl is-active smm-video-status.socket)" == active ]]
[[ "$(systemctl is-active smm-video-decoder.socket || true)" == inactive ]]
[[ "$(systemctl is-enabled smm-video-decoder.socket || true)" == disabled ]]
[[ "$(sudo cat "$capacity/revision")" == 7dad29ddd7864c6c4767f3f6da2e4a3c3740ebf2 ]]
mountunit="$(systemd-escape --path --suffix=mount "$state/input")"
[[ "$(systemctl is-active "$mountunit")" == active ]]
[[ "$(systemctl is-enabled "$mountunit")" == enabled ]]
[[ "$(sudo find "$state" -mindepth 1 -maxdepth 1 -printf '%f\n' | sort)" == "$(printf '%s\n' input video-jobs.sqlite | sort)" ]]
[[ -z "$(sudo find "$state/input" -mindepth 1 -maxdepth 1 -print -quit)" ]]
for p in "$base" "$authority" "$state/video-intake-admissions.sqlite" "/etc/systemd/system/$socket" "/etc/systemd/system/$unit" "/run/systemd/system/$probe" /run/smm-video-intake.sock; do
  sudo test ! -e "$p"; sudo test ! -L "$p"
done
for p in "$socket" smm-video-intake@preflight.service "$probe"; do
  fragment="$(systemctl show "$p" -p FragmentPath --value)"
  [[ -z "$fragment" ]]
done
pid="$(systemctl --user show "$svc" -p MainPID --value)"
[[ "$pid" =~ ^[1-9][0-9]*$ ]]
db_before="$(sudo sha256sum "$state/video-jobs.sqlite" | cut -d' ' -f1)"
echo VIDEO_INTAKE_STAGE_PREFLIGHT_OK
stage=install-code
changed=1
sudo install -d -m 0755 "$base" "$authority"
for p in src/runtime/video-intake-service.ts src/runtime/video-intake-stage-probe.ts \
  src/runtime/video-intake-approval.ts src/runtime/video-intake-admissions.ts \
  src/runtime/video-intake-recovery-marker.ts \
  src/runtime/video-intake-handler.ts src/runtime/video-intake-frame.ts \
  src/runtime/video-private-intake.ts src/runtime/video-installed-storage.ts \
  src/runtime/video-job-journal.ts src/runtime/video-worker-contract.ts \
  src/providers/chatgpt-video-stage.ts src/providers/linkedin-rest-video-contract.ts; do
  sudo install -d -m 0755 "$base/$(dirname "$p")"
  git -C "$repo" show "$rev:$p" | sudo tee "$base/$p" >/dev/null
  sudo chmod 0444 "$base/$p"
  git -C "$repo" show "$rev:$p" | sudo cmp -s - "$base/$p"
done
printf '%s\n' '{"type":"module"}' | sudo tee "$base/package.json" >/dev/null
sudo chmod 0444 "$base/package.json"
stage=initialize-admissions
sudo -u "$account" -- /usr/bin/flock -n -E 75 "$lock" /usr/bin/node --experimental-strip-types --input-type=module - <<'JS'
import {inspectLockedVideoStorageCandidate} from '/opt/smm-video-intake/src/runtime/video-installed-storage.ts';
import {inspectVideoIntakeCandidate} from '/opt/smm-video-intake/src/runtime/video-private-intake.ts';
import {openVideoIntakeAdmissionsCandidate} from '/opt/smm-video-intake/src/runtime/video-intake-admissions.ts';
await inspectLockedVideoStorageCandidate();
if((await inspectVideoIntakeCandidate('/var/lib/smm-video-broker')).state!=='empty')process.exit(1);
const a=await openVideoIntakeAdmissionsCandidate('/var/lib/smm-video-broker');a.close();
JS
[[ "$(sudo stat -c '%u:%a:%F' "$state/video-intake-admissions.sqlite")" == "$uid:600:regular file" ]]
echo VIDEO_INTAKE_EMPTY_ADMISSION_LEDGER_READY
stage=install-disabled-units
scratch="$(mktemp -d)"
for p in "$socket" "$unit"; do
  git -C "$repo" show "$rev:deploy/video/$p" > "$scratch/$p"
  sudo install -m 0644 "$scratch/$p" "/etc/systemd/system/$p"
  sudo cmp -s "$scratch/$p" "/etc/systemd/system/$p"
done
# Probe uses exactly the worker restrictions, replacing the socket stdio and
# entrypoint only. It never writes media or creates approvals.
sed -e 's|video-intake-service.ts$|video-intake-stage-probe.ts|' \
  -e 's/^Type=exec$/Type=oneshot\nRemainAfterExit=yes/' \
  -e 's/^RuntimeMaxSec=125s$/TimeoutStartSec=30s/' \
  -e 's/^StandardInput=socket$/StandardInput=null/' \
  -e 's/^StandardOutput=socket$/StandardOutput=journal/' \
  "$scratch/$unit" > "$scratch/$probe"
grep -q 'video-intake-stage-probe.ts$' "$scratch/$probe"
sudo install -m 0644 "$scratch/$probe" "/run/systemd/system/$probe"
probe_created=1
sudo systemctl daemon-reload
stage=namespace-probe
if ! sudo systemctl start "$probe"; then
  sudo systemctl show "$probe" -p Result -p ExecMainCode -p ExecMainStatus -p ActiveState -p SubState >&2 || true
  sudo journalctl -u "$probe" -b --no-pager -n 40 -o cat >&2 || true
  exit 1
fi
# The probe is Type=oneshot with a bounded start and retained exit state.
[[ "$(systemctl show "$probe" -p SubState --value)" == exited ]]
[[ "$(systemctl show "$probe" -p Result --value)" == success ]]
[[ "$(systemctl show "$probe" -p ExecMainStatus --value)" == 0 ]]
sudo journalctl -u "$probe" -b --no-pager -o cat | grep -Fx VIDEO_INTAKE_WRITER_NAMESPACE_OK
sudo systemctl stop "$probe"
sudo rm -- "/run/systemd/system/$probe"
probe_created=0
sudo systemctl daemon-reload
stage=verify
[[ "$(systemctl is-active "$socket" || true)" == inactive ]]
[[ "$(systemctl is-enabled "$socket" || true)" == disabled ]]
sudo test ! -e /run/smm-video-intake.sock
[[ -z "$(sudo find "$authority" -mindepth 1 -maxdepth 1 -print -quit)" ]]
[[ -z "$(sudo find "$state/input" -mindepth 1 -maxdepth 1 -print -quit)" ]]
[[ "$(sudo sha256sum "$state/video-jobs.sqlite" | cut -d' ' -f1)" == "$db_before" ]]
[[ "$(systemctl --user show "$svc" -p MainPID --value)" == "$pid" ]]
[[ "$(systemctl is-active smm-video-status.socket)" == active ]]
[[ "$(systemctl is-active smm-video-decoder.socket || true)" == inactive ]]
printf '%s\n' "$rev" | sudo tee "$base/revision" >/dev/null
sudo chmod 0444 "$base/revision"
complete=1
echo VIDEO_INTAKE_SERVICE_STAGED_DISABLED
echo VIDEO_INTAKE_PRODUCTION_JOURNAL_UNCHANGED
echo NO_GATEWAY_CHANGE
echo NO_APPROVAL_PROVISIONED
echo NO_REAL_VIDEO_TRANSFER
echo NO_PUBLICATION
