// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,realpath,mkdir,writeFile,chmod,rename,symlink,rm,readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { openVideoFixedInputControllerCandidate } from '../src/runtime/video-fixed-input-controller.ts';
import { type VideoWorkerRequest } from '../src/runtime/video-worker-contract.ts';
const now=()=>1000,bytes=Buffer.alloc(64,7);
function receipt(q:VideoWorkerRequest){
  return {version:1,jobId:q.jobId,sha256:q.sha256,byteLength:q.byteLength,decoderVerified:true,publicationEnabled:false,
    width:1080,height:1920,duration:243,fps:24,videoCodec:'h264',audioCodec:'aac',channels:2,sampleRate:48000};
}
async function fixture(fn:(root:string,path:string)=>Promise<void>){
  const root=await mkdtemp(join(await realpath(tmpdir()),'smm-vfixed-'));
  const dir=join(root,'input'),path=join(dir,'source.mp4');
  try{await mkdir(dir,{mode:0o700});await writeFile(path,bytes,{mode:0o444});await fn(root,path);}
  finally{await rm(root,{recursive:true,force:true});}
}
test('fixed input controller hashes original bytes, claims once and persists receipt',async()=>{
  await fixture(async(root,path)=>{
    let calls=0;
    const c=await openVideoFixedInputControllerCandidate(root,async q=>{calls++;return receipt(q);},now);
    try{
      const q=await c.submit();
      assert.equal(q.sha256,createHash('sha256').update(bytes).digest('hex'));
      await assert.rejects(c.dispatch({...q,sha256:'b'.repeat(64)}));
      assert.equal(calls,0);
      assert.equal(c.status().state,'queued');
      assert.equal((await c.dispatch(q)).decoderVerified,true);
      await assert.rejects(c.dispatch(q));await assert.rejects(c.submit());
      assert.equal(calls,1);assert.deepEqual(await readFile(path),bytes);
    }finally{c.close();}
    const r=await openVideoFixedInputControllerCandidate(root,async()=>{throw Error('unexpected');},now);
    try{assert.equal(r.status().state,'validated');await assert.rejects(r.submit());}finally{r.close();}
  });
});
test('fixed input rejects symlink and writable file before submit',async()=>{
  await fixture(async(root,path)=>{
    const c=await openVideoFixedInputControllerCandidate(root,async()=>{throw Error('unexpected');},now);
    try{
      await chmod(path,0o644);await assert.rejects(c.submit());
      await chmod(path,0o444);await rename(path,path+'.original');await symlink(path+'.original',path);
      await assert.rejects(c.submit());assert.equal(c.status().state,'idle');
    }finally{c.close();}
  });
});
test('changed bytes before dispatch block decoder and retain claim',async()=>{
  await fixture(async(root,path)=>{
    let calls=0;
    const c=await openVideoFixedInputControllerCandidate(root,async q=>{calls++;return receipt(q);},now);
    try{
      const q=await c.submit();
      await chmod(path,0o644);await writeFile(path,Buffer.alloc(64,8));await chmod(path,0o444);
      await assert.rejects(c.dispatch(q));assert.equal(calls,0);assert.equal(c.status().state,'claimed');
    }finally{c.close();}
  });
});
test('same-byte inode replacement while decoding cannot validate',async()=>{
  await fixture(async(root,path)=>{
    const c=await openVideoFixedInputControllerCandidate(root,async q=>{
      await rename(path,path+'.original');await writeFile(path,bytes,{mode:0o444});return receipt(q);
    },now);
    try{
      const q=await c.submit();await assert.rejects(c.dispatch(q));assert.equal(c.status().state,'claimed');
      await assert.rejects(c.submit());
    }finally{c.close();}
  });
});
test('decoder failure retains claim without retry or input removal',async()=>{
  await fixture(async(root,path)=>{
    let calls=0;
    const c=await openVideoFixedInputControllerCandidate(root,async()=>{calls++;throw Error('worker lost');},now);
    try{
      const q=await c.submit();await assert.rejects(c.dispatch(q));await assert.rejects(c.dispatch(q));
      assert.equal(calls,1);assert.equal(c.status().state,'claimed');assert.deepEqual(await readFile(path),bytes);
    }finally{c.close();}
  });
});
