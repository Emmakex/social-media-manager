// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Fixed-path production intake worker. Receive-only; no provider credentials,
// external network, decoder dispatch or publication. Installed disabled.
import { createVideoSocketInputCandidate } from './video-socket-input.ts';
import { lstat } from 'node:fs/promises';
import { PassThrough } from 'node:stream';
import { openVideoIntakeApprovalCandidate } from './video-intake-approval.ts';
import { openVideoIntakeAdmissionsCandidate } from './video-intake-admissions.ts';
import { acceptInstalledVideoIntakeCandidate } from './video-intake-handler.ts';
import { inspectVideoIntakeCandidate } from './video-private-intake.ts';
import { inspectLockedVideoStorageCandidate } from './video-installed-storage.ts';
import { beginVideoIntakeRecoveryCandidate,videoIntakeRecoveryPendingCandidate } from './video-intake-recovery-marker.ts';
const root='/var/lib/smm-video-broker';
const authority='/etc/smm-video-intake';
function deny():never{throw Error('VIDEO_INTAKE_SERVICE_REJECTED');}
async function run(){
  const uid=process.getuid?.();
  if(!uid||uid===65534||process.argv.length!==2)deny();
  await inspectLockedVideoStorageCandidate();
  if(await videoIntakeRecoveryPendingCandidate(root)||(await inspectVideoIntakeCandidate(root)).state!=='empty')deny();
  // Missing approval denies before opening the ledger or reading socket bytes.
  const grant=await openVideoIntakeApprovalCandidate(authority);
  const ledgerStat=await lstat(root+'/video-intake-admissions.sqlite');
  if(!ledgerStat.isFile()||ledgerStat.uid!==uid||ledgerStat.nlink!==1||(ledgerStat.mode&0o7777)!==0o600)deny();
  const ledger=await openVideoIntakeAdmissionsCandidate(root);
  const controller=new AbortController();
  const input=new PassThrough({highWaterMark:64*1024});
  const adapter=createVideoSocketInputCandidate(controller.signal);
  const fd=adapter.input;
  input.on('error',()=>{});
  let reason='unspecified',received=0;
  const started=performance.now();
  const abort=()=>{controller.abort();input.destroy();fd.destroy();};
  fd.on('error',()=>{if(reason==='unspecified')reason='input-error';abort();});
  let idle:ReturnType<typeof setTimeout>|undefined;
  const reset=()=>{if(idle)clearTimeout(idle);idle=setTimeout(()=>{reason='input-idle';abort();},10000);};
  const total=setTimeout(()=>{reason='approval-or-total-deadline';abort();},Math.max(1,Math.min(120000,grant.expiresAt-Date.now())));
  try{
    const approved=await grant.consume(ledger);
    const pending=await beginVideoIntakeRecoveryCandidate(root);
    reset();
    fd.on('data',b=>{received+=typeof b==='string'?Buffer.byteLength(b):b.byteLength;reset();});
    fd.once('end',()=>{if(reason==='unspecified')reason='input-eof';if(idle)clearTimeout(idle);});
    fd.pipe(input);
    await acceptInstalledVideoIntakeCandidate(input,approved,grant.check,controller.signal);
    if(controller.signal.aborted)deny();
    await pending.finishAfterQueued();
    console.error('VIDEO_INTAKE_QUEUED framedBytes='+received+' transientReads='+adapter.diagnostics().transientReads);
    await new Promise<void>((ok,fail)=>process.stdout.write(JSON.stringify({
      version:1,state:'queued',decoderVerified:false,publicationEnabled:false
    }),e=>e?fail(e):ok()));
  }catch(e){
    // Diagnostic only; count includes the small canonical frame header.
    console.error('VIDEO_INTAKE_FAILURE reason='+reason+' framedBytes='+received+
      ' elapsedMs='+Math.round(performance.now()-started)+
      ' readCode='+adapter.diagnostics().failureCode+' transientReads='+adapter.diagnostics().transientReads);
    throw e;
  }finally{clearTimeout(total);if(idle)clearTimeout(idle);fd.unpipe(input);input.destroy();fd.destroy();ledger.close();}
}
try{await run();}catch{console.error('VIDEO_INTAKE_SERVICE_REJECTED');process.exitCode=1;}
