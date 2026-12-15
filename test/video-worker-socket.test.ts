// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,realpath,rm,chmod,stat,symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createConnection } from 'node:net';
import { createVideoWorkerRequest,type VideoWorkerRequest,VIDEO_WORKER_MESSAGE_MAX } from '../src/runtime/video-worker-contract.ts';
import { startVideoWorkerSocketCandidate,requestVideoWorkerCandidate } from '../src/runtime/video-worker-socket.ts';
const now=()=>1000,sha='a'.repeat(64),size=149254193;
const request=()=>createVideoWorkerRequest(sha,size,now());
function receipt(q:VideoWorkerRequest){
  return {version:1,jobId:q.jobId,sha256:q.sha256,byteLength:q.byteLength,decoderVerified:true,publicationEnabled:false,
    width:1080,height:1920,duration:243,fps:24,videoCodec:'h264',audioCodec:'aac',channels:2,sampleRate:48000};
}
async function rootTest(fn:(root:string)=>Promise<void>){
  const root=await mkdtemp(join(await realpath(tmpdir()),'smm-vsock-'));
  try{await fn(root);}finally{await rm(root,{recursive:true,force:true});}
}
test('real Unix socket carries exact bounded request and digest-bound receipt',async()=>{
  await rootTest(async root=>{
    const q=request();let calls=0;
    const s=await startVideoWorkerSocketCandidate(root,async got=>{calls++;assert.deepEqual(got,q);return receipt(got);},now);
    try{
      assert.equal((await stat(join(root,'video-worker.sock'))).mode&0o777,0o600);
      const r=await requestVideoWorkerCandidate(root,q,now);
      assert.equal(r.jobId,q.jobId);assert.equal(r.sha256,sha);
      assert.equal(r.publicationEnabled,false);assert.equal(calls,1);
      await assert.rejects(startVideoWorkerSocketCandidate(root,async got=>receipt(got),now));
    }finally{await s.close();}
  });
});
test('wrong receipt and malformed or oversized frames are rejected',async()=>{
  await rootTest(async root=>{
    let calls=0;
    const s=await startVideoWorkerSocketCandidate(root,async q=>{calls++;return {...receipt(q),sha256:'b'.repeat(64)};},now);
    try{
      for(const body of [Buffer.from('{"version":1,"version":1}'),Buffer.alloc(VIDEO_WORKER_MESSAGE_MAX+1,65)]){
        await new Promise<void>(ok=>{
          const sock=createConnection(join(root,'video-worker.sock'));
          sock.on('error',()=>{});sock.on('data',()=>{});sock.once('close',()=>ok());sock.end(body);
        });
      }
      assert.equal(calls,0);
      await assert.rejects(requestVideoWorkerCandidate(root,request(),now));
      assert.equal(calls,1);
    }finally{await s.close();}
  });
});
test('concurrent request is rejected while first handler is active',async()=>{
  await rootTest(async root=>{
    let entered!:()=>void,release!:()=>void;
    const started=new Promise<void>(ok=>{entered=ok;});
    const held=new Promise<void>(ok=>{release=ok;});
    const s=await startVideoWorkerSocketCandidate(root,async q=>{entered();await held;return receipt(q);},now);
    const first=requestVideoWorkerCandidate(root,request(),now);
    try{
      await started;await assert.rejects(requestVideoWorkerCandidate(root,request(),now));
      release();assert.equal((await first).sha256,sha);
    }finally{release();await first.catch(()=>{});await s.close();}
  });
});
test('private directory and actual socket required; no symlink or stale endpoint takeover',async()=>{
  await rootTest(async root=>{
    await chmod(root,0o755);
    await assert.rejects(startVideoWorkerSocketCandidate(root,async q=>receipt(q),now));
    await chmod(root,0o700);
    await symlink('/dev/null',join(root,'video-worker.sock'));
    await assert.rejects(requestVideoWorkerCandidate(root,request(),now));
    await assert.rejects(startVideoWorkerSocketCandidate(root,async q=>receipt(q),now));
  });
});
