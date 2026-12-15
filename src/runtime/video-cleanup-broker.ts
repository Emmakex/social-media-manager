// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// The trusted installed launcher holds the same exclusive flock as all writers.
// No uncertain/claimed/failed job cleanup through this routine path.
import { constants as C } from 'node:fs';
import { open,readdir,lstat } from 'node:fs/promises';
import { join } from 'node:path';
import { openVideoJobJournalCandidate } from './video-job-journal.ts';
import { planVideoDiscardCandidate,discardVideoRecoveryCandidate } from './video-intake-recovery.ts';
import { beginVideoIntakeRecoveryCandidate,videoIntakeRecoveryPendingCandidate } from './video-intake-recovery-marker.ts';
import { verifyValidatedVideoSourceCandidate } from './video-validated-ranges.ts';
import { parseCleanupTarget,verifyCleanupGrant,parseCleanupTrust,type CleanupTrust,type CleanupTarget } from './video-cleanup-contract.ts';
type Trust=Readonly<{trust:CleanupTrust;fingerprint:string}>;
type Deps=Readonly<{root:string;assertLocked:()=>Promise<unknown>;readTrust:()=>Promise<Trust>;signal:AbortSignal;now?:()=>number}>;
function deny():never{throw Error('video cleanup denied or recovery required');}
async function validated(d:Deps){
  const now=d.now??Date.now;
  await d.assertLocked();
  if(d.signal.aborted||await videoIntakeRecoveryPendingCandidate(d.root))deny();
  const names=await readdir(join(d.root,'input'));if(names.length!==1||names[0]!=='source.mp4')deny();
  const j=await openVideoJobJournalCandidate(d.root,now,true);
  try{const s=j.status();if(s.state!=='validated'||!s.receipt)deny();return s;}finally{j.close();}
}
export async function planValidatedCleanup(d:Deps){
  parseCleanupTrust((await d.readTrust()).trust);
  const s=await validated(d);
  await verifyValidatedVideoSourceCandidate(d.root,{sha256:s.sha256,byteLength:s.byteLength},d.now??Date.now,d.signal);
  const p=await planVideoDiscardCandidate(d.root,d.now??Date.now);
  if(p.action!=='discard-job'||p.fileCount!==1||d.signal.aborted)deny();
  return parseCleanupTarget({jobId:s.jobId,sha256:s.sha256,byteLength:s.byteLength,fingerprint:p.fingerprint});
}
export async function applyValidatedCleanup(d:Deps,raw:unknown){
  const now=d.now??Date.now,t=await d.readTrust(),g=verifyCleanupGrant(raw,t.trust,now());
  const check=async()=>{
    if(d.signal.aborted)deny();await d.assertLocked();
    const latest=await d.readTrust();
    if(latest.fingerprint!==t.fingerprint||JSON.stringify(latest.trust)!==JSON.stringify(t.trust))deny();
    verifyCleanupGrant(g,latest.trust,now());if(d.signal.aborted)deny();
  };
  await check();
  const target=await planValidatedCleanup(d);
  if(JSON.stringify(target)!==JSON.stringify(g.target))deny();
  const s=await validated(d);await check();
  // Durable marker precedes any destructive action; a crash never yields idle.
  const pending=await beginVideoIntakeRecoveryCandidate(d.root);
  const archive=join(d.root,'video-cleanup-'+s.jobId+'.json');
  const f=await open(archive,C.O_WRONLY|C.O_CREAT|C.O_EXCL|C.O_NOFOLLOW,0o600);
  try{
    await f.writeFile(JSON.stringify({version:1,target,receipt:s.receipt,authorizedAt:g.issuedAt,cleanupEpoch:g.epoch})+'\n');await f.sync();
    const dir=await open(d.root,C.O_RDONLY|C.O_DIRECTORY|C.O_NOFOLLOW);try{await dir.sync();}finally{await dir.close();}
  }finally{await f.close();}
  await check();
  const result=await discardVideoRecoveryCandidate(d.root,target.fingerprint,check,now);
  if(result.state!=='empty'||result.deleted!==1||d.signal.aborted)deny();
  await check();await pending.finishAfterRelease();
  return Object.freeze({state:'empty' as const,publicationEnabled:false as const});
}
