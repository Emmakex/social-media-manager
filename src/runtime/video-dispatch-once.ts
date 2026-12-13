// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Fixed-input operator dispatch. No intake, provider, publication or deletion.
import { inspectLockedVideoStorageCandidate } from './video-installed-storage.ts';
import { videoIntakeRecoveryPendingCandidate } from './video-intake-recovery-marker.ts';
import { inspectVideoIntakeCandidate } from './video-private-intake.ts';
import { openInstalledVideoControllerCandidate } from './video-fixed-input-controller.ts';
import { parseVideoWorkerRequest } from './video-worker-contract.ts';
const root='/var/lib/smm-video-broker';
function deny():never{throw Error('VIDEO_DISPATCH_REJECTED');}
async function run(){
  const uid=process.getuid?.(),sha=process.argv[2],bytes=Number(process.argv[3]);
  if(!uid||uid===65534||process.argv.length!==4||!/^[a-f0-9]{64}$/.test(sha)||
     !Number.isSafeInteger(bytes)||String(bytes)!==process.argv[3]||bytes<16||bytes>160*1024*1024)deny();
  await inspectLockedVideoStorageCandidate();
  if(await videoIntakeRecoveryPendingCandidate(root)||(await inspectVideoIntakeCandidate(root)).state!=='occupied')deny();
  const controller=await openInstalledVideoControllerCandidate();
  try{
    const s=controller.status();
    if(s.state!=='queued'||s.expired||s.sha256!==sha||s.byteLength!==bytes)deny();
    const q=parseVideoWorkerRequest({version:1,jobId:s.jobId,sha256:s.sha256,byteLength:s.byteLength,expiresAt:s.expiresAt},Date.now());
    const r=await controller.dispatch(q);
    const final=controller.status();
    if(final.state!=='validated'||final.jobId!==q.jobId||final.sha256!==sha||final.byteLength!==bytes||
       !final.receipt||JSON.stringify(final.receipt)!==JSON.stringify(r))deny();
    console.log(JSON.stringify({state:'validated',digestVerified:true,byteLength:r.byteLength,width:r.width,height:r.height,
      duration:r.duration,fps:r.fps,videoCodec:r.videoCodec,audioCodec:r.audioCodec,channels:r.channels,sampleRate:r.sampleRate,
      publicationEnabled:false}));
    console.log('VIDEO_REAL_DECODER_VALIDATED');
  }finally{controller.close();}
}
try{await run();}catch{console.error('VIDEO_DISPATCH_REJECTED');process.exitCode=1;}
