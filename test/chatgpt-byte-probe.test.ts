// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createByteProbe,parseByteProbeConfig } from '../src/service/chatgpt-byte-probe.ts';
const now=1700000000000,host='files.example.test',url='https://'+host+'/image?token=synthetic-secret';
const config={mode:'digest-only',host,expiresAt:now+60000};
const bytes=Buffer.from([137,80,78,71,13,10,26,10,1,2]);
test('digest probe rejects unconfigured, expired, malformed and different hosts before any retrieval',async()=>{
  let calls=0;const retrieve=async()=>{calls++;return {bytes,mime:'image/png' as const};};
  for(const v of [null,{}, {...config,host:'*.example.test'}, {...config,host:'127.0.0.1'}, {...config,expiresAt:now}, {...config,expiresAt:now+1800001},{...config,extra:true}]){
    assert.throws(()=>parseByteProbeConfig(v,now));
    await assert.rejects(createByteProbe(async()=>v,retrieve,()=>now)(url));
  }
  await assert.rejects(createByteProbe(async()=>config,retrieve,()=>now)('https://other.example.test/image'));
  assert.equal(calls,0);
});
test('digest only, rechecks configuration and permits one active retrieval',async()=>{
  let current:unknown=config;
  let release!:()=>void;
  let started!:()=>void;
  const ready=new Promise<void>(r=>{started=r;});
  const barrier=new Promise<void>(r=>{release=r;});
  const probe=createByteProbe(async()=>current,async(u,hosts,mime)=>{assert.equal(u,url);assert.deepEqual(hosts,[host]);assert.equal(mime,'image/png');started();await barrier;return {bytes,mime:'image/png'};},()=>now);
  const first=probe(url,'image/png');await ready;
  await assert.rejects(probe(url,'image/png'));release();
  assert.deepEqual(await first,{bytesRetrieved:true,byteLength:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex'),mime:'image/png',provenanceVerified:false,publicationEnabled:false});
  const changed=createByteProbe(async()=>current,async()=>{current={...config,expiresAt:now+120000};return {bytes,mime:'image/png'};},()=>now);
  await assert.rejects(changed(url,'image/png'));
});
