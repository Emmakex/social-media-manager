#!/usr/bin/env bash
# Copyright (c) 2026 Eduardo Yauri. All rights reserved.
# Exact original, bounded temporary local handoff and independent owner review.
# Default review-only does not contact LinkedIn. No Posts route.
set -Eeuo pipefail
umask 077
export LC_ALL=C SYSTEMD_PAGER=cat
mode="${1:-review-only}"
[[ "$(id -un)" == ubuntu && "$(hostname -s)" == kairoseth-devops-01 && "$#" -le 1 ]]
[[ "$mode" == review-only || "$mode" == upload-once ]]
repo="$(git rev-parse --show-toplevel)"
rev="$(git -C "$repo" rev-parse HEAD)"
sha=cfea793ef51a216cc2e18ece0b63c63a5fa7e76acff6616f240fff2df2bb3e08
bytes=149254193
state=/var/lib/smm-video-broker
lock=/var/lib/smm-video-capacity/locks/broker.lock
provision=/run/lock/smm-video-decoder-provision
svc=smm-public-connection.service
node="$HOME/smm-node-dec09.D9Z61uVl/node-v24.24.0-private/node"
[[ "$HOME" == /home/ubuntu && -x "$node" && ! -L "$node" && "$("$node" --version)" == v24.24.0 ]]
[[ "$(cat /opt/smm-video-intake/revision)" == 9e21635468dfa762b369f951fc327d7d3ef9b43f ]]
[[ "$(cat /opt/smm-video-decoder/revision)" == 76b1b8dc7bd5658eddbfdcefd4509ae11a922091 ]]
[[ "$(cat /var/lib/smm-video-capacity/revision)" == 7dad29ddd7864c6c4767f3f6da2e4a3c3740ebf2 ]]
[[ "$(systemctl --user is-active "$svc")" == active ]]
base="$(systemctl --user show "$svc" -p WorkingDirectory --value)"
[[ "$(git -C "$base" rev-parse HEAD)" == e1743135d515e4435d5ec2bccee676bb1754d23c ]]
pid="$(systemctl --user show "$svc" -p MainPID --value)"
[[ "$pid" =~ ^[1-9][0-9]*$ ]]
git -C "$repo" diff --quiet HEAD -- src scripts package.json
[[ -z "$(git -C "$repo" ls-files --others --exclude-standard -- src scripts)" ]]
sudo -v
sudo mkdir -m 0700 "$provision"
lab=""
stage=preflight
cleanup(){
  local rc=$?
  trap - EXIT
  if [[ "$rc" != 0 ]]; then echo "VIDEO_OWNER_HANDOFF_FAILED_AT=$stage RC=$rc" >&2; fi
  if [[ -n "$lab" ]]; then
    [[ "$lab" =~ ^/run/smm-vupload\.[A-Za-z0-9]{8}$ ]] || exit 1
    # The root-controlled parent prevents substitution of the cleanup target.
    sudo rm -rf --one-file-system -- "$lab"
  fi
  sudo rmdir "$provision"
  echo VIDEO_OWNER_TEMPORARY_HANDOFF_REMOVED
  echo NO_PUBLICATION
  exit "$rc"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
journal="$HOME/.smm-linkedin-video-attempts"
if [[ ! -e "$journal" && ! -L "$journal" ]]; then mkdir -m 0700 "$journal"; fi
[[ "$(realpath -e "$journal")" == "$journal" && "$(stat -c '%u:%a:%F' "$journal")" == "$(id -u):700:directory" ]]
stage=prepare
lab="$(sudo mktemp -d /run/smm-vupload.XXXXXXXX)"
[[ "$lab" =~ ^/run/smm-vupload\.[A-Za-z0-9]{8}$ ]]
sudo chmod 0711 "$lab"
sudo install -d -m 0755 "$lab/app"
# Exact root-owned runtime closure from the reviewed checkout. No npm install,
# environment-supplied code, dependency changes or writable source directory.
for p in src/runtime/video-owner-upload-cli.ts src/runtime/video-owner-upload.ts \
  src/runtime/video-validated-ranges.ts src/runtime/video-upload-attempt-journal.ts \
  src/runtime/video-job-journal.ts src/runtime/video-worker-contract.ts \
  src/runtime/video-intake-recovery-marker.ts \
  src/providers/linkedin-enrollment-reader.ts src/providers/linkedin-vault.ts \
  src/providers/linkedin-identity.ts src/providers/linkedin-video-upload-sequence.ts \
  src/providers/linkedin-video-upload-https.ts src/providers/linkedin-rest-video-contract.ts \
  src/providers/linkedin-little-text.ts src/providers/chatgpt-video-stage.ts; do
  sudo install -D -m 0444 "$repo/$p" "$lab/app/$p"
  git -C "$repo" show "$rev:$p" | sudo cmp -s - "$lab/app/$p"
done
sudo install -m 0444 "$repo/scripts/smm-video-owner-handoff.py" "$lab/handoff.py"
git -C "$repo" show "$rev:scripts/smm-video-owner-handoff.py" | sudo cmp -s - "$lab/handoff.py"
printf '%s\n' '{"type":"module"}' | sudo tee "$lab/app/package.json" >/dev/null
sudo chmod 0444 "$lab/app/package.json"
stage=local-handoff-and-owner-review
db_before="$(sudo sha256sum "$state/video-jobs.sqlite" "$state/video-intake-admissions.sqlite")"
# Keep the real broker lock for the entire handoff/use. The root helper never
# opens the owner's credential vault. The owner runtime never sees broker paths.
# Timeout bounds the temporary copy lifetime and interactive approval window.
sudo /usr/bin/flock -n -E 75 "$lock" /usr/bin/bash -c '
  set -Eeuo pipefail
  lab="$1"; sha="$2"; bytes="$3"; mode="$4"; node="$5"
  /usr/bin/python3 -I -B "$lab/handoff.py" "$lab" "$sha" "$bytes"
  /usr/sbin/runuser --pty -u ubuntu -- /usr/bin/env -i HOME=/home/ubuntu PATH=/usr/bin:/bin LANG=C LC_ALL=C \
    /usr/bin/timeout --foreground --signal=TERM --kill-after=5s 930s \
    "$node" --experimental-strip-types "$lab/app/src/runtime/video-owner-upload-cli.ts" "$mode" "$lab/source"
' smm-video-owner "$lab" "$sha" "$bytes" "$mode" "$node"
stage=verify-original
[[ "$(sudo sha256sum "$state/video-jobs.sqlite" "$state/video-intake-admissions.sqlite")" == "$db_before" ]]
echo VIDEO_PRODUCTION_JOURNALS_UNCHANGED
[[ "$(systemctl --user show "$svc" -p MainPID --value)" == "$pid" ]]
[[ "$(sudo sha256sum "$state/input/source.mp4" | cut -d' ' -f1)" == "$sha" ]]
echo VIDEO_OWNER_ORIGINAL_UNCHANGED
echo NO_GATEWAY_CHANGE
