// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCompletedVideoReceipt,parseUploadedVideoReceipt } from '../src/runtime/video-owner-readiness.ts';
const owner='urn:li:person:fixture',video='urn:li:video:fixture',planHash='a'.repeat(64),partHash='b'.repeat(64);
const sha256='cfea793ef51a216cc2e18ece0b63c63a5fa7e76acff6616f240fff2df2bb3e08';
function rows(){
  const stages:Record<string,unknown>[]=[{stage:'claimed',owner,sha256,byteLength:149254193,planHash},
    {stage:'initialize-started',planHash},{stage:'initialized',planHash,video}];
  for(let i=0;i<36;i++)stages.push({stage:'part-started',index:i,partHash,planHash},{stage:'part-accepted',index:i,partHash,planHash,etag:'part-'+i});
  for(const stage of ['finalize-started','finalized','availability-started','pending'])stages.push({stage,video,planHash});
  return stages;
}
const encode=(a:Record<string,unknown>[])=>a.map((data,i)=>JSON.stringify({at:1000+i,data})).join('\n')+'\n';
test('readiness requires one complete exact original receipt and binds owner and asset',()=>{
  const a=rows();
  assert.deepEqual(parseCompletedVideoReceipt(encode(a),owner),{owner,video,sha256,byteLength:149254193,parts:36});
  assert.throws(()=>parseCompletedVideoReceipt(encode(a),'urn:li:person:other'));
  assert.throws(()=>parseCompletedVideoReceipt(encode(a.slice(0,-1)),owner));
  for(const [index,patch] of [[0,{sha256:'c'.repeat(64)}],[4,{index:2}],[6,{etag:'part-0'}],[76,{video:'urn:li:video:other'}],[78,{stage:'stopped'}]] as const){
    const altered=rows();Object.assign(altered[index],patch);
    assert.throws(()=>parseCompletedVideoReceipt(encode(altered),owner));
  }
});

test('generic reader binds trusted descriptor and refuses incomplete or undersized part sequences',()=>{
  const descriptor={sha256:'c'.repeat(64),byteLength:32};
  const a=rows();
  const small=[{...a[0],...descriptor},...a.slice(1,7),...a.slice(-4)];
  assert.deepEqual(parseUploadedVideoReceipt(encode(small),owner,descriptor),{owner,video,...descriptor,parts:2});
  assert.throws(()=>parseUploadedVideoReceipt(encode(small),owner,{...descriptor,sha256:'d'.repeat(64)}));
  assert.throws(()=>parseUploadedVideoReceipt(encode(small),owner,{...descriptor,byteLength:33}));
  const tooLarge=9*1024*1024;
  assert.throws(()=>parseUploadedVideoReceipt(encode([{...small[0],byteLength:tooLarge},...small.slice(1)]),owner,{...descriptor,byteLength:tooLarge}));
  assert.throws(()=>parseCompletedVideoReceipt(encode(small),owner));
});
