// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createVideoWorkerRequest,parseVideoWorkerRequest,parseVideoWorkerReceipt,
  encodeVideoWorkerMessage,decodeVideoWorkerMessage,createVideoWorkerMailboxCandidate,
  VIDEO_WORKER_JOB_MS,VIDEO_WORKER_MESSAGE_MAX } from '../src/runtime/video-worker-contract.ts';
import { VIDEO_STAGE_MAX_BYTES } from '../src/providers/chatgpt-video-stage.ts';
const now=1000,sha='a'.repeat(64),size=149254193;
const request=()=>createVideoWorkerRequest(sha,size,now);
function receipt(q:ReturnType<typeof request>){
  return {version:1,jobId:q.jobId,sha256:q.sha256,byteLength:q.byteLength,decoderVerified:true,publicationEnabled:false,
    width:1080,height:1920,duration:243,fps:24,videoCodec:'h264',audioCodec:'aac',channels:2,sampleRate:48000};
}
test('request binds opaque job ID, exact digest, size and bounded lifetime',()=>{
  const q=request();assert.match(q.jobId,/^[a-f0-9]{64}$/);assert.notEqual(q.jobId,request().jobId);
  assert.equal(q.expiresAt,now+VIDEO_WORKER_JOB_MS);
  assert.deepEqual(parseVideoWorkerRequest(decodeVideoWorkerMessage(encodeVideoWorkerMessage(q)),now),q);
  for(const bad of [{...q,path:'/input/source.mp4'},{...q,url:'https://example.com'},{...q,sha256:'bad'},
    {...q,byteLength:VIDEO_STAGE_MAX_BYTES+1},{...q,expiresAt:q.expiresAt+1},{...q,version:2}])
    assert.throws(()=>parseVideoWorkerRequest(bad,now));
  assert.throws(()=>parseVideoWorkerRequest(q,q.expiresAt));
});
test('receipt binds exact request and supported profile, never grants publication',()=>{
  const q=request(),r=receipt(q);
  const result=parseVideoWorkerReceipt(r,q,now+1);
  assert.equal(result.sha256,sha);assert.equal(result.publicationEnabled,false);
  assert.deepEqual(parseVideoWorkerReceipt(decodeVideoWorkerMessage(encodeVideoWorkerMessage(result)),q,now+1),result);
  for(const bad of [{...r,jobId:'b'.repeat(64)},{...r,sha256:'b'.repeat(64)},{...r,byteLength:size-1},
    {...r,publicationEnabled:true},{...r,decoderVerified:false},{...r,width:1920},{...r,fps:Infinity},
    {...r,sampleRate:46000},{...r,duration:301},{...r,videoCodec:'hevc'},{...r,stderr:'private'}])
    assert.throws(()=>parseVideoWorkerReceipt(bad,q,now+1));
  assert.throws(()=>parseVideoWorkerReceipt(r,q,q.expiresAt));
});
test('message decoding rejects duplicate keys, multiple frames, noncanonical and oversized input',()=>{
  for(const b of [Buffer.from('{"a":1,"a":2}'),Buffer.from('{}{}'),Buffer.from(' {}'),Buffer.from([0xff,0xff]),
    Buffer.alloc(VIDEO_WORKER_MESSAGE_MAX+1),Buffer.from('{"a":"\\u0061"}')])
    assert.throws(()=>decodeVideoWorkerMessage(b));
});
test('mailbox allows one job, exact completion once, and rejects stale receipts',()=>{
  let t=now;const m=createVideoWorkerMailboxCandidate(()=>t);
  assert.equal(m.status(),'idle');
  const q=m.begin(sha,size);assert.equal(m.status(),'pending');
  assert.throws(()=>m.begin(sha,size));
  assert.throws(()=>m.complete(receipt(request())));
  assert.equal(m.status(),'pending');
  assert.equal(m.complete(receipt(q)).jobId,q.jobId);
  assert.throws(()=>m.complete(receipt(q)));assert.equal(m.status(),'idle');
  const next=m.begin(sha,size);t=next.expiresAt;assert.equal(m.status(),'expired');
  assert.throws(()=>m.complete(receipt(next)));assert.throws(()=>m.begin(sha,size));
  assert.throws(()=>m.abandon(q.jobId));m.abandon(next.jobId);
  assert.equal(m.status(),'idle');
});
