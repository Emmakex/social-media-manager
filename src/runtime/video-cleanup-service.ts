// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import { createVideoSocketInputCandidate } from './video-socket-input.ts';
import { inspectLockedVideoStorageCandidate } from './video-installed-storage.ts';
import { readInstalledVideoCleanupTrustCandidate } from './video-receive-delegation.ts';
import { serveVideoCleanup } from './video-cleanup-transport.ts';
async function run(){
  if(!process.getuid?.()||process.getuid()===65534||process.argv.length!==2)throw Error();
  const signal=AbortSignal.timeout(30000);
  await inspectLockedVideoStorageCandidate();
  const input=createVideoSocketInputCandidate(signal).input;input.on('error',()=>{});
  try{
    const b=await serveVideoCleanup(input,{root:'/var/lib/smm-video-broker',assertLocked:inspectLockedVideoStorageCandidate,
      readTrust:readInstalledVideoCleanupTrustCandidate,signal});
    if(signal.aborted)throw Error();
    await new Promise<void>((ok,fail)=>process.stdout.write(b,e=>e?fail(e):ok()));
  }finally{input.destroy();}
}
try{await run();}catch{console.error('VIDEO_CLEANUP_UNAVAILABLE_CHECK_STATUS');process.exitCode=1;}
