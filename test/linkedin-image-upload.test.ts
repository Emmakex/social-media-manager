// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { imagePlanHash,parseImagePlan } from '../src/core/linkedin-image-plan.ts';
import { parseImageRegistration,uploadClaimedImageCandidate } from '../src/providers/linkedin-image-upload.ts';
const id='C_TEST_123',asset='urn:li:digitalmediaAsset:'+id;
const url='https://api.linkedin.com/mediaUpload/'+id+'/feedshare-uploadedImage/0?sync=1&ut=synthetic';
const mechanism='com.linkedin.digitalmedia.uploading.MediaUploadHttpRequest';
const bytes=Buffer.from([137,80,78,71,13,10,26,10,1,2,3]); // synthetic; no real media
const accountId='linkedin-personal:'+'a'.repeat(64);
const plan=parseImagePlan({schema:'linkedin-single-image-v1',workspaceId:'smm-owner-workspace',draftId:'12345678-1234-4234-8234-123456789abc',planId:'22345678-1234-4234-8234-123456789abc',
  accountId,revision:1,text:'Approved text',visibility:'PUBLIC',expiresAt:200000,image:{assetId:'32345678-1234-4234-8234-123456789abc',
  sha256:createHash('sha256').update(bytes).digest('hex'),byteLength:bytes.length,mime:'image/png',width:1,height:1,altText:'Approved image'}});
const input=()=>({plan,approvedHash:imagePlanHash(plan),bytes:Buffer.from(bytes),identity:{accountId,subject:'TEST123',accessToken:'synthetic-token',expiresAt:1000}});
const registration=(uploadUrl=url,headers:Record<string,string>={})=>({value:{asset,uploadMechanism:{[mechanism]:{uploadUrl,headers}}}});
const response=(body=registration())=>new Response(JSON.stringify(body),{status:200,headers:{'content-type':'application/json'}});
test('registration binds HTTPS host, asset, image route and synchronous mode',()=>{
  assert.equal(parseImageRegistration(registration()).url,url);
  assert.equal(parseImageRegistration(registration(url.replace('api.linkedin.com/mediaUpload','www.linkedin.com/dms-uploads'),{'media-type-family':'STILLIMAGE'})).stillImage,true);
  for(const bad of [
    url.replace('https:','http:'),url.replace('api.linkedin.com','api.linkedin.com.evil.example'),
    url.replace('api.linkedin.com','api.linkedin.com@evil.example'),
    url.replace('api.linkedin.com','api.linkedin.com:444'),
    url.replace(id,'OTHER'),url.replace('feedshare-uploadedImage','uploadedVideo'),
    url.replace('sync=1','sync=0'),url+'&sync=1',url+'#x',url.replace('/0?','/0/../0x?')
  ])assert.throws(()=>parseImageRegistration(registration(bad)));
  assert.throws(()=>parseImageRegistration(registration(url,{authorization:'secret'})));
});
test('mocked candidate registers once and transfers exact approved bytes once; no post',async()=>{
  const calls:{url:string;init?:RequestInit}[]=[];
  const send:typeof fetch=async (u,init)=>{calls.push({url:String(u),init});return calls.length===1?response():new Response(null,{status:201});};
  const r=await uploadClaimedImageCandidate(input(),send,()=>1000);
  assert.deepEqual(r,{state:'uploaded',stage:'upload',asset,readinessVerified:false});
  assert.equal(calls.length,2);
  assert.equal(calls[0].url,'https://api.linkedin.com/v2/assets?action=registerUpload');
  assert.equal(calls[0].init?.method,'POST');
  const body=JSON.parse(String(calls[0].init?.body)).registerUploadRequest;
  assert.equal(body.owner,'urn:li:person:TEST123');assert.deepEqual(body.supportedUploadMechanism,['SYNCHRONOUS_UPLOAD']);
  assert.equal(calls[1].url,url);assert.equal(calls[1].init?.method,'PUT');
  assert.deepEqual(Buffer.from(calls[1].init?.body as Uint8Array),bytes);
  for(const c of calls){assert.equal(c.init?.redirect,'error');assert.equal(new Headers(c.init?.headers).get('authorization'),'Bearer synthetic-token');}
  assert.ok(!JSON.stringify(r).includes('synthetic-token'));assert.ok(!JSON.stringify(r).includes('uploadUrl'));
});
test('tampering, wrong identity and expired approval make no request',async()=>{
  let calls=0;const send:typeof fetch=async()=>{calls++;throw Error('must not send');};
  const bad=input();bad.bytes[0]^=1;
  for(const v of [bad,{...input(),approvedHash:'f'.repeat(64)},{...input(),identity:{...input().identity,accountId:'other'}}]){
    assert.equal((await uploadClaimedImageCandidate(v,send,()=>1000)).stage,'preflight');
  }
  assert.equal((await uploadClaimedImageCandidate(input(),send,()=>200000)).state,'failed');assert.equal(calls,0);
});
test('invalid response, rejection, uncertain upload and expiry stop without retry',async()=>{
  for(const first of [
    new Response(null,{status:403}),new Response(null,{status:503}),
    response(registration('https://evil.example/upload?sync=1')),
    new Response('x'.repeat(32769),{headers:{'content-type':'application/json'}})
  ]){
    let calls=0;const send:typeof fetch=async()=>{calls++;return first;};
    const r=await uploadClaimedImageCandidate(input(),send,()=>1000);
    assert.equal(r.stage,'register');assert.notEqual(r.state,'uploaded');assert.equal(calls,1);
  }
  for(const code of [400,429,503,200,302]){
    let calls=0;const send:typeof fetch=async()=>++calls===1?response():new Response(null,{status:code});
    const r=await uploadClaimedImageCandidate(input(),send,()=>1000);
    assert.equal(r.asset,asset);assert.notEqual(r.state,'uploaded');assert.equal(calls,2);
  }
  let calls=0,clock=1000;
  const send:typeof fetch=async()=>{calls++;clock=200000;return response();};
  assert.equal((await uploadClaimedImageCandidate(input(),send,()=>clock)).state,'failed');assert.equal(calls,1);
  calls=0;const fail:typeof fetch=async()=>{if(++calls===1)return response();throw Error('timeout');};
  assert.equal((await uploadClaimedImageCandidate(input(),fail,()=>1000)).state,'unknown');assert.equal(calls,2);
});
