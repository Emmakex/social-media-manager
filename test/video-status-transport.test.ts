// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable,PassThrough } from 'node:stream';
import { createVideoStatusRequest,createVideoStatusReply,parseVideoStatusReply,parseVideoStatusRequest,
  encodeVideoStatusFrame,decodeVideoStatusFrame,redactVideoStatus } from '../src/runtime/video-status-contract.ts';
import { serveVideoStatusCandidate,readVideoStatusFrame } from '../src/runtime/video-status-transport.ts';
const idle={state:'idle',publicationEnabled:false};
test('status transport exposes only redacted state, nonce and disabled flags',async()=>{
  const q=createVideoStatusRequest(),frame=encodeVideoStatusFrame(q);
  const response=await serveVideoStatusCandidate(Readable.from([frame.subarray(0,6),frame.subarray(6)]),
    ()=>({state:'claimed',expired:false,publicationEnabled:false,sha256:'private',jobId:'private',receipt:{private:true}}));
  const parsed=parseVideoStatusReply(decodeVideoStatusFrame(response),q);
  assert.deepEqual(parsed,{version:1,nonce:q.nonce,state:'validating',ingestionEnabled:false,publicationEnabled:false});
  assert.equal(response.includes('private'),false);
});
test('status accepts only status operation and exact request fields before reading journal',async()=>{
  let reads=0;
  const q=createVideoStatusRequest();
  for(const frame of [
    Buffer.from(JSON.stringify({...q,operation:'submit'})),
    Buffer.from(JSON.stringify({...q,path:'/input/source.mp4'})),
    Buffer.from('{"version":1,"version":1}'),
    Buffer.alloc(4097),
    Buffer.concat([encodeVideoStatusFrame(q),Buffer.from('{}')])
  ]){
    await assert.rejects(serveVideoStatusCandidate(Readable.from([frame]),()=>{reads++;return idle;}));
  }
  assert.equal(reads,0);
});
test('replies are bound to nonce and cannot advertise ingestion or publication',()=>{
  const q=createVideoStatusRequest(),r=createVideoStatusReply(q,idle);
  assert.throws(()=>parseVideoStatusReply(r,createVideoStatusRequest()));
  assert.throws(()=>parseVideoStatusReply({...r,publicationEnabled:true},q));
  assert.throws(()=>parseVideoStatusReply({...r,ingestionEnabled:true},q));
  assert.throws(()=>parseVideoStatusReply({...r,jobId:'extra'},q));
  assert.throws(()=>parseVideoStatusRequest({...q,nonce:'invalid'}));
});
test('expired work is never advertised as retryable; invalid status fails closed',()=>{
  for(const state of ['queued','claimed']){
    assert.equal(redactVideoStatus({state,expired:true,publicationEnabled:false}),'recovery-required');
  }
  assert.equal(redactVideoStatus({state:'validated',publicationEnabled:false}),'validated');
  assert.throws(()=>redactVideoStatus({state:'claimed',publicationEnabled:false}));
  assert.throws(()=>redactVideoStatus({state:'idle',publicationEnabled:true}));
});
test('incomplete status stream times out',async()=>{
  const p=new PassThrough();
  const result=readVideoStatusFrame(p,30);
  p.write(Buffer.from('{'));
  await assert.rejects(result);
  assert.equal(p.destroyed,true);
});
