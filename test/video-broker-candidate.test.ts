// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,realpath,rm,readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { openVideoBrokerCandidate } from '../src/runtime/video-broker-candidate.ts';
import { type VideoWorkerRequest } from '../src/runtime/video-worker-contract.ts';
import { validateStagedVideoCandidate } from '../src/runtime/video-validation-candidate.ts';
const now=()=>1000,sha='a'.repeat(64),size=149254193;
function receipt(q:VideoWorkerRequest){
  return {version:1,jobId:q.jobId,sha256:q.sha256,byteLength:q.byteLength,decoderVerified:true,publicationEnabled:false,
    width:1080,height:1920,duration:243,fps:24,videoCodec:'h264',audioCodec:'aac',channels:2,sampleRate:48000};
}
async function rootTest(fn:(root:string)=>Promise<void>){
  const root=await mkdtemp(join(await realpath(tmpdir()),'smm-vbroker-'));
  try{await fn(root);}finally{await rm(root,{recursive:true,force:true});}
}
test('broker claims exact submitted job before executor and persists result before reply',async()=>{
  await rootTest(async root=>{
    let calls=0;
    const b=await openVideoBrokerCandidate(root,async q=>{calls++;return receipt(q);},now);
    try{
      const q=b.submit(sha,size);
      await assert.rejects(b.dispatch({...q,sha256:'b'.repeat(64)}));
      assert.equal(calls,0);assert.equal(b.status().state,'queued');
      const r=await b.dispatch(q);
      assert.equal(r.sha256,sha);assert.equal(b.status().state,'validated');
      await assert.rejects(b.dispatch(q));assert.equal(calls,1);
    }finally{await b.close();}
    const reopened=await openVideoBrokerCandidate(root,async q=>{calls++;return receipt(q);},now);
    try{assert.equal(reopened.status().state,'validated');assert.throws(()=>reopened.submit(sha,size));assert.equal(calls,1);}
    finally{await reopened.close();}
  });
});
test('executor failure retains exclusive durable claim; no implicit retry or release',async()=>{
  await rootTest(async root=>{
    let calls=0;
    const b=await openVideoBrokerCandidate(root,async()=>{calls++;throw Error('private failure');},now);
    try{
      const q=b.submit(sha,size);
      await assert.rejects(b.dispatch(q));
      assert.equal(b.status().state,'claimed');
      await assert.rejects(b.dispatch(q));assert.equal(calls,1);
      assert.throws(()=>b.submit(sha,size));
    }finally{await b.close();}
    const reopened=await openVideoBrokerCandidate(root,async q=>{calls++;return receipt(q);},now);
    try{assert.equal(reopened.status().state,'claimed');assert.throws(()=>reopened.submit(sha,size));}
    finally{await reopened.close();}
  });
});
test('invalid executor receipt cannot advance durable job',async()=>{
  await rootTest(async root=>{
    const b=await openVideoBrokerCandidate(root,async q=>({...receipt(q),publicationEnabled:true}),now);
    try{
      const q=b.submit(sha,size);
      await assert.rejects(b.dispatch(q));assert.equal(b.status().state,'claimed');
    }finally{await b.close();}
  });
});
const nativeAvailable=process.platform==='linux'&&['/usr/bin/ffmpeg','/usr/bin/ffprobe'].every(p=>spawnSync(p,['-version'],{stdio:'ignore'}).status===0);
test('synthetic native decode through real socket and durable journal preserves original bytes',
  {skip:!nativeAvailable,timeout:30000},async()=>{
  await rootTest(async root=>{
    const path=join(root,'source.mp4');
    const g=spawnSync('/usr/bin/ffmpeg',['-nostdin','-v','error','-f','lavfi','-i','color=c=black:s=128x192:r=24',
      '-f','lavfi','-i','sine=frequency=440:sample_rate=48000','-t','2','-c:v','libx264','-threads','2','-pix_fmt','yuv420p',
      '-c:a','aac','-ac','2','-movflags','+faststart',path],{stdio:'ignore',timeout:15000});
    assert.equal(g.status,0);
    const bytes=await readFile(path),hash=createHash('sha256').update(bytes).digest('hex');
    // Native execution is allowed here only for the trusted synthetic fixture.
    // Production must never execute this adapter inside the gateway.
    const b=await openVideoBrokerCandidate(root,async(q,signal)=>{
      const v=await validateStagedVideoCandidate(path,q.byteLength,q.sha256,signal);
      return {version:1,jobId:q.jobId,sha256:v.sha256,byteLength:v.byteLength,decoderVerified:v.decoderVerified,
        publicationEnabled:v.publicationEnabled,width:v.width,height:v.height,duration:v.duration,fps:v.fps,
        videoCodec:v.videoCodec,audioCodec:v.audioCodec,channels:v.channels,sampleRate:v.sampleRate};
    },now);
    try{
      const q=b.submit(hash,bytes.length),r=await b.dispatch(q);
      assert.equal(r.decoderVerified,true);assert.equal(r.publicationEnabled,false);
      assert.equal(b.status().state,'validated');assert.deepEqual(await readFile(path),bytes);
    }finally{await b.close();}
  });
});
