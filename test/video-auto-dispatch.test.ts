// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,mkdir,chmod,writeFile,readFile,rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { openVideoFixedInputControllerCandidate } from '../src/runtime/video-fixed-input-controller.ts';
import { openVideoJobJournalCandidate } from '../src/runtime/video-job-journal.ts';
import { dispatchQueuedVideoCandidate } from '../src/runtime/video-auto-dispatch.ts';
import { beginVideoIntakeRecoveryCandidate } from '../src/runtime/video-intake-recovery-marker.ts';
import { VIDEO_WORKER_JOB_MS,type VideoWorkerRequest } from '../src/runtime/video-worker-contract.ts';
async function fixture(fn:(f:Awaited<ReturnType<typeof make>>)=>Promise<void>){
  const root=await mkdtemp(join(tmpdir(),'smm-vauto-'));
  try{await fn(await make(root));}finally{await rm(root,{recursive:true,force:true});}
}
async function make(root:string){
  await chmod(root,0o700);await mkdir(join(root,'input'),{mode:0o700});
  let t=Date.now(),calls=0,broken=false,locked=true;
  const now=()=>t,bytes=Buffer.alloc(64,7),sha256=createHash('sha256').update(bytes).digest('hex');
  const j=await openVideoJobJournalCandidate(root,now);j.close();
  const decode=async(q:VideoWorkerRequest)=>{
    calls++;if(broken)throw Error('lost decoder reply');
    return {version:1,jobId:q.jobId,sha256:q.sha256,byteLength:q.byteLength,decoderVerified:true,publicationEnabled:false,
      width:720,height:1280,duration:8,fps:24,videoCodec:'h264',audioCodec:'aac',channels:2,sampleRate:48000};
  };
  const open=()=>openVideoFixedInputControllerCandidate(root,decode,now);
  const run=()=>dispatchQueuedVideoCandidate({root,open,now,assertLocked:async()=>{if(!locked)throw Error('not locked');}});
  const queue=async()=>{
    await writeFile(join(root,'input/source.mp4'),bytes,{mode:0o600});await chmod(join(root,'input/source.mp4'),0o444);
    const j=await openVideoJobJournalCandidate(root,now);try{return j.submit(sha256,bytes.length);}finally{j.close();}
  };
  return {root,run,queue,bytes,calls:()=>calls,breakDecoder:()=>{broken=true;},expire:()=>{t+=VIDEO_WORKER_JOB_MS;},unlock:()=>{locked=false;}};
}
test('automatic broker dispatch validates one queued original and leaves terminal source untouched',async()=>{
  await fixture(async f=>{
    assert.equal((await f.run()).state,'idle');
    await f.queue();assert.equal((await f.run()).state,'validated');assert.equal((await f.run()).state,'validated');
    assert.equal(f.calls(),1);assert.deepEqual(await readFile(join(f.root,'input/source.mp4')),f.bytes);
  });
});
test('automatic dispatch cannot retry a claimed or expired job, or bypass intake recovery/lock',async()=>{
  await fixture(async f=>{
    await f.queue();f.breakDecoder();await assert.rejects(f.run());
    assert.equal((await f.run()).state,'recovery-required');assert.equal(f.calls(),1);
  });
  await fixture(async f=>{
    await f.queue();f.expire();assert.equal((await f.run()).state,'recovery-required');assert.equal(f.calls(),0);
  });
  await fixture(async f=>{
    await f.queue();const marker=await beginVideoIntakeRecoveryCandidate(f.root);
    assert.equal((await f.run()).state,'recovery-required');assert.equal(f.calls(),0);
    await marker.finishAfterQueued();f.unlock();await assert.rejects(f.run());assert.equal(f.calls(),0);
  });
});
