// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import test from 'node:test';
import assert from 'node:assert/strict';
import {VIDEO_MAX_BYTES,prepareVideoInitializeCandidate,parseVideoInitialization,prepareVideoPartCandidate,
  prepareVideoFinalizeCandidate,classifyVideoAvailability} from '../src/providers/linkedin-rest-video-contract.ts';
const now=1700000000000,owner='urn:li:person:CI_OWNER',video='urn:li:video:CI_VIDEO';
const base='https://www.linkedin.com/dms-uploads/CI_VIDEO/uploadedVideo';
const bytes=Buffer.from([1,2,3,4,5,6]);
const init=()=>({value:{video,uploadUrlsExpireAt:now+60000,uploadToken:'',
  uploadInstructions:[{firstByte:0,lastByte:2,uploadUrl:base+'?part=0'},{firstByte:3,lastByte:5,uploadUrl:base+'?part=1'}]}});
const observations=()=>[{index:0,status:200,redirected:false,etag:'"abc"'},{index:1,status:201,redirected:false,etag:'/ambry-video/signedId/fixture.bin'}];
test('offline initialize uses personal owner and bounded bytes, no authorization',()=>{
  const r=prepareVideoInitializeCandidate(owner,6);
  assert.deepEqual(JSON.parse(r.body),{initializeUploadRequest:{owner,fileSizeBytes:6,uploadCaptions:false,uploadThumbnail:false}});
  assert.equal(r.publicationEnabled,false);assert.equal(Object.hasOwn(r.headers,'authorization'),false);
  for(const n of [0,-1,1.2,VIDEO_MAX_BYTES+1,Infinity])assert.throws(()=>prepareVideoInitializeCandidate(owner,n));
  assert.throws(()=>prepareVideoInitializeCandidate('urn:li:organization:123',6));
});
test('multipart ranges cover exact bytes with no gaps, overlap, reordering or duplicate URLs',()=>{
  assert.equal(parseVideoInitialization(init(),6,now).parts.length,2);
  for(const change of [ {firstByte:2},{firstByte:4},{lastByte:4},{lastByte:6},{uploadUrl:base+'?part=0'}]){
    const x=init();Object.assign(x.value.uploadInstructions[1],change);
    assert.throws(()=>parseVideoInitialization(x,6,now));
  }
  const x=init();x.value.uploadInstructions.reverse();assert.throws(()=>parseVideoInitialization(x,6,now));
  assert.throws(()=>parseVideoInitialization(init(),6,now+60000));
});
test('capability rejects unsafe origins, credentials, path escapes, fragments and malformed queries',()=>{
  for(const u of ['http://www.linkedin.com/dms-uploads/x?y=z','https://evil.example/dms-uploads/x?y=z',
    'https://www.linkedin.com:444/dms-uploads/x?y=z','https://a@www.linkedin.com/dms-uploads/x?y=z',
    'https://www.linkedin.com/other/x?y=z','https://www.linkedin.com/dms-uploads/%2e%2e/x?y=z',
    'https://www.linkedin.com/dms-uploads/a%2fb?y=z',base+'?y=%0a',base+'?y=%zz',base+'?y=z#x']){
    const x=init();x.value.uploadInstructions[0].uploadUrl=u;assert.throws(()=>parseVideoInitialization(x,6,now));
  }
});
test('part preparation copies only exact inclusive byte range',()=>{
  const b=Buffer.from(bytes),r=prepareVideoPartCandidate(init(),b,1,now);
  assert.deepEqual(r.body,Buffer.from([4,5,6]));b.fill(0);assert.deepEqual(r.body,Buffer.from([4,5,6]));
  assert.equal(r.publicationEnabled,false);assert.throws(()=>prepareVideoPartCandidate(init(),bytes,2,now));
});
test('finalization requires complete ordered nonredirected part observations',()=>{
  const r=prepareVideoFinalizeCandidate(init(),6,observations(),now);
  assert.deepEqual(JSON.parse(r.body),{finalizeUploadRequest:{video,uploadToken:'',uploadedPartIds:['abc','/ambry-video/signedId/fixture.bin']}});
  for(const change of [{status:503},{redirected:true},{etag:null},{etag:'abc'},{etag:'a,b'},{index:0}]){
    const a=observations();Object.assign(a[1],change);assert.throws(()=>prepareVideoFinalizeCandidate(init(),6,a,now));
  }
  assert.throws(()=>prepareVideoFinalizeCandidate(init(),6,observations().slice(0,1),now));
});
test('availability is exact-owner exact-video explicit status only; no publication grant',()=>{
  const o={video,owner,status:200,redirected:false,body:{id:video,owner,status:'AVAILABLE'}};
  assert.equal(classifyVideoAvailability(o),'available');
  assert.equal(classifyVideoAvailability({...o,status:403}),'unknown');
  assert.equal(classifyVideoAvailability({...o,body:{...o.body,owner:'urn:li:person:OTHER'}}),'unknown');
  assert.equal(classifyVideoAvailability({...o,body:{...o.body,status:'PROCESSING'}}),'pending');
  assert.equal(classifyVideoAvailability({...o,body:{...o.body,status:'PROCESSING_FAILED'}}),'failed');
});
