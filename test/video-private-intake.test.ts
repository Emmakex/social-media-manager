// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,realpath,mkdir,rm,readdir,readFile,lstat,writeFile,symlink,open } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { inspectVideoIntakeCandidate,receiveVideoIntakeCandidate } from '../src/runtime/video-private-intake.ts';
import { openVideoJobJournalCandidate } from '../src/runtime/video-job-journal.ts';
import { openVideoFixedInputControllerCandidate } from '../src/runtime/video-fixed-input-controller.ts';
const bytes=Buffer.alloc(64,7);bytes.writeUInt32BE(16);bytes.write('ftyp',4);
const expected={sha256:createHash('sha256').update(bytes).digest('hex'),byteLength:bytes.length};
const auth=async()=>{};
function reply(body:AsyncIterable<Uint8Array>=(async function*(){yield bytes.subarray(0,5);yield bytes.subarray(5);})()){
  return {status:200,headers:{'content-type':'video/mp4','content-length':String(bytes.length)},body};
}
async function fixture(fn:(root:string,input:string)=>Promise<void>){
  const root=await mkdtemp(join(await realpath(tmpdir()),'smm-intake-'));
  const input=join(root,'input');
  try{await mkdir(input,{mode:0o700});const j=await openVideoJobJournalCandidate(root);j.close();await fn(root,input);}
  finally{await rm(root,{recursive:true,force:true});}
}
test('original bytes are durable, read-only and bound to the queued decoder request',async()=>{
  await fixture(async(root,input)=>{
    assert.equal((await inspectVideoIntakeCandidate(root)).state,'empty');
    const r=await receiveVideoIntakeCandidate(root,reply(),expected,auth);
    assert.equal(r.decoderVerified,false);assert.equal(r.publicationEnabled,false);
    assert.equal(r.request.sha256,expected.sha256);
    assert.deepEqual(await readdir(input),['source.mp4']);
    const path=join(input,'source.mp4');
    assert.deepEqual(await readFile(path),bytes);
    assert.equal((await lstat(path)).mode&0o7777,0o444);
    assert.equal((await inspectVideoIntakeCandidate(root)).state,'occupied');
    await assert.rejects(receiveVideoIntakeCandidate(root,reply(),expected,auth));
    const c=await openVideoFixedInputControllerCandidate(root,async q=>({
      version:1,jobId:q.jobId,sha256:q.sha256,byteLength:q.byteLength,decoderVerified:true,publicationEnabled:false,
      width:128,height:192,duration:2,fps:24,videoCodec:'h264',audioCodec:'aac',channels:2,sampleRate:48000
    }));
    try{assert.equal(c.status().state,'queued');assert.equal((await c.dispatch(r.request)).decoderVerified,true);}
    finally{c.close();}
  });
});
test('incorrect digest and interrupted stream retain partial reservation across reopen',async()=>{
  for(const body of [reply(),reply((async function*(){yield bytes.subarray(0,8);throw Error('interrupted');})())]){
    await fixture(async(root,input)=>{
      await assert.rejects(receiveVideoIntakeCandidate(root,body,{...expected,sha256:'a'.repeat(64)},auth));
      assert.deepEqual(await readdir(input),['.incoming.mp4']);
      assert.equal((await inspectVideoIntakeCandidate(root)).state,'recovery-required');
      await assert.rejects(receiveVideoIntakeCandidate(root,reply(),expected,auth));
      const j=await openVideoJobJournalCandidate(root);try{assert.equal(j.status().state,'idle');}finally{j.close();}
    });
  }
});
test('wrong headers, initial authority denial and unexpected source do not accept data',async()=>{
  await fixture(async(root,input)=>{
    await assert.rejects(receiveVideoIntakeCandidate(root,{...reply(),status:206},expected,auth));
    await assert.rejects(receiveVideoIntakeCandidate(root,reply(),expected,async()=>{throw Error('denied');}));
    assert.deepEqual(await readdir(input),[]);
    await symlink('/dev/null',join(input,'source.mp4'));
    assert.equal((await inspectVideoIntakeCandidate(root)).state,'recovery-required');
    await assert.rejects(receiveVideoIntakeCandidate(root,reply(),expected,auth));
  });
});
test('one active intake rejects competing calls and leaves one exact queued asset',async()=>{
  await fixture(async(root,input)=>{
    let entered!:()=>void,release!:()=>void;
    const started=new Promise<void>(r=>{entered=r;}),gate=new Promise<void>(r=>{release=r;});
    const body=(async function*(){entered();await gate;yield bytes;})();
    const work=receiveVideoIntakeCandidate(root,reply(body),expected,auth);
    await started;
    try{await assert.rejects(receiveVideoIntakeCandidate(root,reply(),expected,auth));}
    finally{release();}
    await work;assert.deepEqual(await readdir(input),['source.mp4']);
  });
});
test('orphan final file and revocation before queueing require explicit recovery',async()=>{
  await fixture(async(root,input)=>{
    let checks=0;
    await assert.rejects(receiveVideoIntakeCandidate(root,reply(),expected,async()=>{if(++checks===5)throw Error('revoked');}));
    assert.equal((await inspectVideoIntakeCandidate(root)).state,'recovery-required');
    assert.deepEqual(await readdir(input),['source.mp4']);
    assert.deepEqual(await readFile(join(input,'source.mp4')),bytes);
  });
  await fixture(async(root,input)=>{
    await writeFile(join(input,'source.mp4'),bytes,{mode:0o444});
    assert.equal((await inspectVideoIntakeCandidate(root)).state,'recovery-required');
  });
});

test('full-size 149254193-byte synthetic transfer preserves exact bytes without accumulating the file',async()=>{
  const length=149254193,chunkSize=64*1024;
  function* chunks(){
    for(let n=0;n<length;n+=chunkSize){
      const b=Buffer.alloc(Math.min(chunkSize,length-n),0x5a);
      if(n===0){b.writeUInt32BE(16);b.write('ftyp',4);}
      yield b;
    }
  }
  const expectedHash=createHash('sha256');
  for(const b of chunks())expectedHash.update(b);
  const e={sha256:expectedHash.digest('hex'),byteLength:length};
  await fixture(async(root,input)=>{
    const r=await receiveVideoIntakeCandidate(root,{
      status:200,headers:{'content-type':'video/mp4','content-length':String(length)},
      body:(async function*(){yield* chunks();})()
    },e,auth);
    assert.equal(r.request.byteLength,length);
    assert.equal(r.request.sha256,e.sha256);
    const f=await open(join(input,'source.mp4'),'r');
    try{
      const h=createHash('sha256'),b=Buffer.alloc(chunkSize);
      let n=0;
      while(n<length){
        const {bytesRead}=await f.read(b,0,Math.min(b.length,length-n),n);
        assert.ok(bytesRead>0);h.update(b.subarray(0,bytesRead));n+=bytesRead;
      }
      assert.equal(h.digest('hex'),e.sha256);
      assert.equal((await f.stat()).size,length);
    }finally{await f.close();}
    assert.equal((await inspectVideoIntakeCandidate(root)).state,'occupied');
  });
});
