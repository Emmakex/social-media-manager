// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Delegated receive-only broker path. Separate from legacy root-file mode.
// Caller owns the real flock, socket ACL, bounded input lifetime and storage.
import type { Readable } from 'node:stream';
import { openSignedVideoReceiveAuthorityCandidate,readInstalledVideoReceiveTrustCandidate } from './video-receive-delegation.ts';
import { readDelegatedVideoIntakeFrameCandidate } from './video-intake-frame.ts';
import { openVideoIntakeAdmissionsCandidate } from './video-intake-admissions.ts';
import { beginVideoIntakeRecoveryCandidate,videoIntakeRecoveryPendingCandidate } from './video-intake-recovery-marker.ts';
import { inspectVideoIntakeCandidate,receiveVideoIntakeCandidate } from './video-private-intake.ts';
function deny():never{throw Error('delegated receive rejected or recovery required');}
export async function acceptDelegatedVideoIntakeCandidate(d:Readonly<{root:string;input:Readable;
  checkStorage:()=>Promise<unknown>;readTrust?:typeof readInstalledVideoReceiveTrustCandidate;signal:AbortSignal;now?:()=>number}>){
  const now=d.now??Date.now;
  const check=async()=>{if(d.signal.aborted)deny();await d.checkStorage();if(d.signal.aborted)deny();};
  let frame:Awaited<ReturnType<typeof readDelegatedVideoIntakeFrameCandidate>>|undefined;
  try{
    await check();
    if(await videoIntakeRecoveryPendingCandidate(d.root)||(await inspectVideoIntakeCandidate(d.root)).state!=='empty')deny();
    frame=await readDelegatedVideoIntakeFrameCandidate(d.input,now);
    const authority=await openSignedVideoReceiveAuthorityCandidate(frame.header.grant,d.readTrust,now);
    await check();
    const ledger=await openVideoIntakeAdmissionsCandidate(d.root,now);
    try{
      const approved=await authority.consume(ledger);
      const pending=await beginVideoIntakeRecoveryCandidate(d.root);
      const authorize=async()=>{await check();await authority.check();};
      const r=await receiveVideoIntakeCandidate(d.root,{status:200,headers:{'content-type':'video/mp4',
        'content-length':String(approved.byteLength)},body:frame.body},approved,authorize,d.signal);
      await authorize();await pending.finishAfterQueued();
      return Object.freeze({version:1 as const,state:'queued' as const,decoderVerified:false as const,publicationEnabled:false as const});
    }finally{ledger.close();}
  }catch{deny();}finally{frame?.close();d.input.destroy();}
}
