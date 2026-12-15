#!/usr/bin/env bash
# One incident only. Explicit operator execution; no provider request.
set -Eeuo pipefail
umask 077
export LC_ALL=C SYSTEMD_PAGER=cat
[[ "$(id -un)" == ubuntu && "$(hostname -s)" == kairoseth-devops-01 && "$#" == 0 ]]
exec 9>"$HOME/.smm-video-routine-stage.lock"
flock -n 9
svc=smm-public-connection.service
systemctl --user is-active --quiet "$svc"
pid=$(systemctl --user show "$svc" -p MainPID --value)
[[ "$pid" =~ ^[1-9][0-9]*$ ]]
node=$(readlink -f "/proc/$pid/exe")
release=$(readlink -f "/proc/$pid/cwd")
[[ "$(git -C "$release" rev-parse HEAD)" == 499af2c3ed68cabc357887f10b0cbc4ca44f55f3 ]]
for name in smm-video-preview smm-video-cleanup; do
  [[ "$(systemctl show "$name@recovery-preflight.service" -p ExecStart --value)" == *'flock -w 3 -E 75 '* ]]
done
cd "$release"
# Stop the gateway before inspecting or moving the journal, so no MCP worker
# can race the operation. Do not run any legacy manual upload concurrently.
restore=0
finish(){
  local rc=$?
  trap - EXIT
  if [[ "$restore" == 1 ]]; then
    systemctl --user start "$svc" && systemctl --user is-active --quiet "$svc" || { echo GATEWAY_RESTORE_FAILED >&2; exit 1; }
    echo GATEWAY_RESTORED
  fi
  exit "$rc"
}
trap finish EXIT
restore=1
systemctl --user stop "$svc"
[[ "$(systemctl --user show "$svc" -p ActiveState --value)" == inactive ]]
[[ "$(systemctl --user show "$svc" -p MainPID --value)" == 0 ]]
"$node" --experimental-strip-types --input-type=module <<'JS'
import assert from 'node:assert/strict';
import { constants as C } from 'node:fs';
import { open,lstat,realpath,readdir,link,unlink } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createVideoUploadGrantStore } from './src/storage/video-upload-grant-store.ts';
import { uploadApprovalHash } from './src/core/video-upload-approval.ts';
import { videoUploadReviewHashCandidate } from './src/providers/linkedin-video-upload-sequence.ts';
import { requestInstalledVideoPreviewCandidate } from './src/runtime/video-preview-transport-candidate.ts';

const id='f9fa184a-4e7f-43eb-8e47-4ab6a42e4b88';
const root=join(homedir(),'.smm-linkedin-video-attempts');
const uid=process.getuid();
const store=createVideoUploadGrantStore(root);
const plan=await store.readPlan(id),grant=await store.readGrant(id);
const hash=uploadApprovalHash(plan);
assert.equal(hash,'83c5e6d902a9ec3b8b18ae5e07183dd05f2ce5c95701360fbe8e15b090519895');
assert.equal(grant.hash,hash);
assert.equal(plan.sha256,'ea14b4a6904191e7ba73a25cf1145458c427d56157c3232f00fb7bad90a3b076');
assert.equal(plan.byteLength,15953474);
assert.equal(await store.jobState(plan),'stopped');
assert.ok(Date.now()>=plan.expiresAt,'old approval must expire');
const dir=await lstat(root);
assert.equal(await realpath(root),root);
assert.ok(dir.isDirectory()&&dir.uid===uid&&(dir.mode&0o7777)===0o700);
for(const name of await readdir(root)){
  const m=/^upload-([a-f0-9-]{36})\.plan\.json$/.exec(name);
  if(!m||m[1]===id)continue;
  const p=await store.readPlan(m[1]);
  if(p.owner===plan.owner&&p.sha256===plan.sha256){
    assert.ok(Date.now()>=p.expiresAt,'another matching plan still valid');
    assert.equal(await store.jobState(p),'not-started','another matching attempt exists');
  }
}
const key=createHash('sha256').update(JSON.stringify([plan.owner,plan.sha256])).digest('hex');
const original=join(root,key+'.jsonl');
const archive=join(root,key+'.before-initialize-'+id+'.archive');
const absent=async(p)=>{try{await lstat(p);assert.fail('path already exists');}catch(e){if(e.code!=='ENOENT')throw e;}};
await absent(archive);
const fh=await open(original,C.O_RDONLY|C.O_NOFOLLOW|C.O_NONBLOCK);
const df=await open(root,C.O_RDONLY|C.O_DIRECTORY|C.O_NOFOLLOW);
try{
  const s=await fh.stat();
  const same=(a,b)=>a.dev===b.dev&&a.ino===b.ino&&a.uid===b.uid&&a.mode===b.mode&&a.size===b.size&&a.mtimeMs===b.mtimeMs&&a.ctimeMs===b.ctimeMs&&a.nlink===b.nlink;
  assert.ok(s.isFile()&&s.uid===uid&&s.nlink===1&&(s.mode&0o7777)===0o600&&s.size>0&&s.size<8192);
  const bytes=await fh.readFile();
  assert.equal(bytes.length,s.size);
  assert.ok(same(s,await fh.stat())&&same(s,await lstat(original)));
  const raw=new TextDecoder('utf-8',{fatal:true}).decode(bytes);
  const lines=raw.split('\n');
  assert.equal(lines.length,3);assert.equal(lines[2],'');
  const rows=lines.slice(0,2).map(JSON.parse);
  const ph=videoUploadReviewHashCandidate(plan);
  assert.deepEqual(rows[0],{at:rows[0].at,data:{stage:'claimed',owner:plan.owner,sha256:plan.sha256,byteLength:plan.byteLength,expiresAt:plan.expiresAt,planHash:ph}});
  assert.deepEqual(rows[1],{at:rows[1].at,data:{stage:'stopped',planHash:ph}});
  assert.equal(raw,rows.map(r=>JSON.stringify(r)+'\n').join(''));
  assert.ok(rows.every(r=>Number.isSafeInteger(r.at)&&r.at>=grant.approvedAt&&r.at<plan.expiresAt)&&rows[1].at>=rows[0].at);
  const probe=await requestInstalledVideoPreviewCandidate({sha256:plan.sha256,byteLength:plan.byteLength},0,15,AbortSignal.timeout(12000));
  assert.equal(probe.length,16);
  assert.ok(same(s,await fh.stat())&&same(s,await lstat(original)));
  assert.equal(await store.jobState(plan),'stopped');
  // No overwrite. Make the archive durable before removing the active name.
  // An interruption leaving both names is fail-closed; never auto-recover.
  await fh.sync();
  await link(original,archive);
  await df.sync();
  const a=await lstat(archive),o=await lstat(original);
  assert.ok(a.dev===s.dev&&a.ino===s.ino&&o.dev===s.dev&&o.ino===s.ino&&a.nlink===2&&o.nlink===2&&a.size===s.size&&a.mtimeMs===s.mtimeMs);
  await unlink(original);
  await df.sync();
  const end=await lstat(archive);
  assert.ok(end.dev===s.dev&&end.ino===s.ino&&end.nlink===1&&end.size===s.size&&end.mtimeMs===s.mtimeMs);
  await absent(original);
  assert.equal(await store.jobState(plan),'stopped');
  console.log('PRE_INITIALIZE_JOURNAL_ARCHIVED');
  console.log('ARCHIVE_SHA256='+createHash('sha256').update(bytes).digest('hex'));
  console.log('OLD_APPROVAL_EXPIRED_AND_CONSUMED');
  console.log('NEW_PRIVATE_APPROVAL_REQUIRED');
  console.log('NO_PROVIDER_REQUEST');
  console.log('NO_PUBLICATION');
}finally{await fh.close();await df.close();}
JS
