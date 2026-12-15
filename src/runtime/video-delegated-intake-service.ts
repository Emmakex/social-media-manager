// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Fixed accepted stream, receive only. Launched under the real shared flock.
import { createVideoSocketInputCandidate } from './video-socket-input.ts';
import { PassThrough } from 'node:stream';
import { lstat } from 'node:fs/promises';
import { acceptDelegatedVideoIntakeCandidate } from './video-delegated-intake.ts';
import { readInstalledVideoReceiveTrustCandidate } from './video-receive-delegation.ts';
import { inspectLockedVideoStorageCandidate,inspectInstalledVideoStorageCandidate } from './video-installed-storage.ts';
const root='/var/lib/smm-video-broker';
async function run(){
  const uid=process.getuid?.();
  if(!uid||uid===65534||process.argv.length!==2)throw Error();
  await readInstalledVideoReceiveTrustCandidate();
  const storage=await inspectLockedVideoStorageCandidate();
  const ledger=await lstat(root+'/video-intake-admissions.sqlite');
  if(!ledger.isFile()||ledger.uid!==uid||ledger.nlink!==1||(ledger.mode&0o7777)!==0o600)throw Error();
  const controller=new AbortController(),input=new PassThrough({highWaterMark:65536});
  const fd=createVideoSocketInputCandidate(controller.signal).input;
  input.on('error',()=>{});
  const abort=()=>{controller.abort();input.destroy();fd.destroy();};
  let idle:ReturnType<typeof setTimeout>|undefined;
  const reset=()=>{if(idle)clearTimeout(idle);idle=setTimeout(abort,10000);};
  const timer=setTimeout(abort,120000);
  fd.on('error',abort);fd.on('data',reset);fd.once('end',()=>{if(idle)clearTimeout(idle);});
  process.once('SIGTERM',abort);process.once('SIGINT',abort);
  try{
    reset();fd.pipe(input);
    const r=await acceptDelegatedVideoIntakeCandidate({root,input,signal:controller.signal,checkStorage:async()=>{
      if(JSON.stringify(await inspectInstalledVideoStorageCandidate())!==JSON.stringify(storage))throw Error();
    }});
    if(controller.signal.aborted)throw Error();
    await new Promise<void>((ok,fail)=>process.stdout.write(JSON.stringify(r),e=>e?fail(e):ok()));
    console.error('VIDEO_DELEGATED_INTAKE_QUEUED');
  }finally{
    clearTimeout(timer);if(idle)clearTimeout(idle);fd.unpipe(input);input.destroy();fd.destroy();
    process.off('SIGTERM',abort);process.off('SIGINT',abort);
  }
}
try{await run();}catch{console.error('VIDEO_DELEGATED_INTAKE_REJECTED_CHECK_STATUS');process.exitCode=1;}
