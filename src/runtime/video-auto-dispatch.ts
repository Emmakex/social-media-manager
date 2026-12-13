// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Automatic decoder dispatch for an admitted, durably queued original only.
// Runs under the installed broker flock. Never receives, deletes or publishes.
import { openVideoFixedInputControllerCandidate,openInstalledVideoControllerCandidate } from './video-fixed-input-controller.ts';
import { videoIntakeRecoveryPendingCandidate } from './video-intake-recovery-marker.ts';
import { inspectVideoIntakeCandidate } from './video-private-intake.ts';
import { inspectLockedVideoStorageCandidate } from './video-installed-storage.ts';
import { parseVideoWorkerRequest } from './video-worker-contract.ts';
type Controller=Awaited<ReturnType<typeof openVideoFixedInputControllerCandidate>>;
const root='/var/lib/smm-video-broker';
function deny():never{throw Error('video automatic dispatch unavailable; inspect status');}
export async function dispatchQueuedVideoCandidate(d:Readonly<{root:string;open:()=>Promise<Controller>;assertLocked:()=>Promise<unknown>;now?:()=>number}>){
  const now=d.now??Date.now;
  await d.assertLocked();
  if(await videoIntakeRecoveryPendingCandidate(d.root))return Object.freeze({state:'recovery-required' as const,publicationEnabled:false as const});
  const c=await d.open();
  try{
    const s=c.status();
    // Never dispatch or recover a previously claimed job. A lost decoder
    // response leaves the claim intact for independent worker-stop recovery.
    if(s.state==='idle')return Object.freeze({state:(await inspectVideoIntakeCandidate(d.root)).state==='empty'?'idle' as const:'recovery-required' as const,publicationEnabled:false as const});
    if(s.state==='claimed'||(s.state==='queued'&&s.expired))return Object.freeze({state:'recovery-required' as const,publicationEnabled:false as const});
    if(s.state==='validated'||s.state==='failed')return Object.freeze({state:s.state,publicationEnabled:false as const});
    if(s.state!=='queued'||(await inspectVideoIntakeCandidate(d.root)).state!=='occupied')deny();
    const q=parseVideoWorkerRequest({version:1,jobId:s.jobId,sha256:s.sha256,byteLength:s.byteLength,expiresAt:s.expiresAt},now());
    await d.assertLocked();
    if(await videoIntakeRecoveryPendingCandidate(d.root))deny();
    const fresh=c.status();
    if(fresh.state!=='queued'||fresh.expired||fresh.jobId!==q.jobId||fresh.sha256!==q.sha256||fresh.byteLength!==q.byteLength||fresh.expiresAt!==q.expiresAt)deny();
    const receipt=await c.dispatch(q),end=c.status();
    if(end.state!=='validated'||end.jobId!==q.jobId||end.sha256!==q.sha256||end.byteLength!==q.byteLength||
      JSON.stringify(end.receipt)!==JSON.stringify(receipt))deny();
    return Object.freeze({state:'validated' as const,publicationEnabled:false as const});
  }finally{c.close();}
}
export async function dispatchInstalledQueuedVideoCandidate(){
  if(!process.getuid?.()||process.getuid()===65534)deny();
  return dispatchQueuedVideoCandidate({root,open:openInstalledVideoControllerCandidate,assertLocked:inspectLockedVideoStorageCandidate});
}
