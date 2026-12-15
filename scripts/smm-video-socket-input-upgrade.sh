#!/usr/bin/env bash
# Copyright (c) 2026 Eduardo Yauri. All rights reserved.
# Install only the accepted descriptor reader fix while broker is empty and disabled.
set -Eeuo pipefail
umask 077
export LC_ALL=C SYSTEMD_PAGER=cat
[[ "$(id -un)" == ubuntu && "$(hostname -s)" == kairoseth-devops-01 && "$#" == 0 ]]
repo="$(git rev-parse --show-toplevel)"
old=e1743135d515e4435d5ec2bccee676bb1754d23c
new=9e21635468dfa762b369f951fc327d7d3ef9b43f
test_rev=f2ecb91e1570179dc0a9fd9adf7bd6ba4300d8f8
base=/opt/smm-video-intake
state=/var/lib/smm-video-broker
lock=/var/lib/smm-video-capacity/locks/broker.lock
provision=/run/lock/smm-video-decoder-provision
svc=smm-public-connection.service
account=smm-video-broker
sudo -v
sudo mkdir -m 0700 "$provision"
scratch="$(mktemp -d)"
changed=0
complete=0
cleanup(){
  local rc=$?
  trap - EXIT
  if [[ "$changed" == 1 && "$complete" != 1 ]]; then
    echo VIDEO_SOCKET_INPUT_WORKER_REVIEW_REQUIRED >&2
    echo "SCRATCH=$scratch" >&2
    exit 1
  fi
  rm -rf -- "$scratch"
  sudo rmdir "$provision"
  exit "$rc"
}
trap cleanup EXIT
check_disabled(){
  for p in smm-video-intake.socket smm-video-decoder.socket; do
    [[ "$(systemctl is-active "$p" || true)" == inactive ]]
    [[ "$(systemctl is-enabled "$p" || true)" == disabled ]]
  done
  [[ -z "$(sudo systemctl list-units --plain --no-legend --state=active,activating,deactivating 'smm-video-intake@*.service' 'smm-video-decoder@*.service' 'smm-video-receive-expire-*.timer' 'smm-video-receive-expire-*.service')" ]]
  for p in /run/smm-video-intake.sock /run/smm-video-decoder.sock /etc/smm-video-intake/video-intake-approval.json \
    "$HOME/.smm-public-connection/routine-video.json" "$state/video-intake-pending"; do
    sudo test ! -e "$p"; sudo test ! -L "$p"
  done
  [[ -z "$(sudo find "$state/input" -mindepth 1 -maxdepth 1 -print -quit)" ]]
}
check_disabled
[[ "$(sudo cat "$base/revision")" == "$old" ]]
[[ "$(sudo cat /opt/smm-video-decoder/status/revision)" == 549c1793d2ab106044066c6beceb9449c478c1d0 ]]
[[ "$(cat /var/lib/smm-video-capacity/revision)" == 7dad29ddd7864c6c4767f3f6da2e4a3c3740ebf2 ]]
[[ "$(systemctl is-active "$(systemd-escape --path --suffix=mount "$state/input")")" == active ]]
[[ "$(systemctl is-active smm-video-status.socket)" == active ]]
[[ "$(systemctl --user is-active "$svc")" == active ]]
gateway_base="$(systemctl --user show "$svc" -p WorkingDirectory --value)"
[[ "$(git -C "$gateway_base" rev-parse HEAD)" == e1743135d515e4435d5ec2bccee676bb1754d23c ]]
pid="$(systemctl --user show "$svc" -p MainPID --value)"
[[ "$pid" =~ ^[1-9][0-9]*$ ]]
for p in smm-video-intake.socket smm-video-intake@.service; do
  git -C "$repo" show "$old:deploy/video/$p" | sudo cmp -s - "/etc/systemd/system/$p"
  git -C "$repo" show "$new:deploy/video/$p" | sudo cmp -s - "/etc/systemd/system/$p"
done
[[ -z "$(systemctl show smm-video-intake.socket -p DropInPaths --value)" ]]
[[ -z "$(systemctl show smm-video-intake@diagnostic-check.service -p DropInPaths --value)" ]]
sudo -u "$account" -- /usr/bin/flock -n -E 75 "$lock" /usr/bin/python3 - "$state" <<'PY'
import sqlite3,sys
from pathlib import Path
p=Path(sys.argv[1])
for name,table in [('video-jobs.sqlite','video_job'),('video-intake-admissions.sqlite','intake_admission')]:
    with sqlite3.connect('file:'+str(p/name)+'?mode=ro',uri=True) as db:
        assert db.execute('PRAGMA quick_check').fetchall()==[('ok',)]
        count=db.execute('SELECT count(*) FROM '+table).fetchone()[0]
        if table=='video_job':assert count==0
        else:assert count==2
PY
before="$(sudo sha256sum "$state/video-jobs.sqlite" "$state/video-intake-admissions.sqlite")"
unchanged=(src/runtime/video-job-journal.ts src/runtime/video-worker-contract.ts src/providers/chatgpt-video-stage.ts \
src/providers/linkedin-rest-video-contract.ts src/runtime/video-intake-stage-probe.ts src/runtime/video-intake-approval.ts \
src/runtime/video-intake-admissions.ts src/runtime/video-private-intake.ts src/runtime/video-installed-storage.ts src/runtime/video-intake-recovery-marker.ts)
unchanged+=(src/runtime/video-intake-handler.ts src/runtime/video-intake-frame.ts)
updates=(src/runtime/video-intake-service.ts)
addition=src/runtime/video-socket-input.ts
sudo test ! -e "$base/$addition"; sudo test ! -L "$base/$addition"
for p in "${unchanged[@]}" "${updates[@]}"; do
  [[ "$(sudo realpath -e "$base/$p")" == "$base/$p" ]]
  [[ "$(sudo stat -c '%u:%a:%h:%F' "$base/$p")" == '0:444:1:regular file' ]]
  git -C "$repo" show "$old:$p" | sudo cmp -s - "$base/$p"
done
for p in "${unchanged[@]}"; do git -C "$repo" show "$new:$p" | sudo cmp -s - "$base/$p"; done
for p in "${updates[@]}" "$addition"; do
  mkdir -p "$scratch/$(dirname "$p")"
  git -C "$repo" show "$new:$p" > "$scratch/$p"
  sudo test ! -e "$base/$p.diagnostics-new"
  sudo test ! -L "$base/$p.diagnostics-new"
done
check_disabled
# Test the new descriptor behavior with the same system Node binary used by the worker.
# The pinned tests are synthetic and use a local socketpair; no real attachment.
[[ "$(git -C "$repo" show "$test_rev:test/video-socket-input.test.ts" | sha256sum | cut -d' ' -f1)" == "$(sha256sum "$repo/test/video-socket-input.test.ts" | cut -d' ' -f1)" ]]
git -C "$repo" diff --quiet "$new" HEAD -- src
git -C "$repo" diff --quiet "$test_rev" HEAD -- test/video-socket-input.test.ts
/usr/bin/node --experimental-strip-types --test "$repo/test/video-socket-input.test.ts"
changed=1
for p in "$addition" "${updates[@]}"; do
  sudo install -m 0444 "$scratch/$p" "$base/$p.diagnostics-new"
  sudo mv -T -- "$base/$p.diagnostics-new" "$base/$p"
  sudo cmp -s "$scratch/$p" "$base/$p"
done
sudo -u "$account" -- /usr/bin/flock -n -E 75 "$lock" /usr/bin/node --experimental-strip-types \
  "$base/src/runtime/video-intake-stage-probe.ts"
check_disabled
[[ "$(sudo sha256sum "$state/video-jobs.sqlite" "$state/video-intake-admissions.sqlite")" == "$before" ]]
[[ "$(systemctl --user show "$svc" -p MainPID --value)" == "$pid" ]]
printf '%s\n' "$new" > "$scratch/revision"
sudo install -m 0444 "$scratch/revision" "$base/revision.diagnostics-new"
sudo mv -T "$base/revision.diagnostics-new" "$base/revision"
complete=1
echo VIDEO_SOCKET_INPUT_WORKER_INSTALLED_DISABLED
echo VIDEO_PRODUCTION_JOURNALS_UNCHANGED
echo NO_GATEWAY_CHANGE
echo NO_REAL_VIDEO_TRANSFER
echo NO_PUBLICATION
