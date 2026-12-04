// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { parseImagePlan,imagePlanHash,assertApprovedImagePlan,parseImageDescriptor,MAX_IMAGE_BYTES,MAX_IMAGE_PIXELS } from '../src/core/linkedin-image-plan.ts';
import { publicationPlanHash } from '../src/storage/mongo-publication.ts';
// Synthetic bytes test integrity only, not image decoding.
const bytes=Buffer.from('normalized image fixture');
const d='12345678-1234-4234-8234-123456789abc',p='22345678-1234-4234-8234-123456789abc',a='32345678-1234-4234-8234-123456789abc';
const account='linkedin-personal:'+'a'.repeat(64);
const fixture=()=>({schema:'linkedin-single-image-v1',workspaceId:'smm-owner-workspace',draftId:d,planId:p,accountId:account,revision:1,text:'Approved text',visibility:'PUBLIC',expiresAt:2000,image:{
  assetId:a,sha256:createHash('sha256').update(bytes).digest('hex'),byteLength:bytes.length,mime:'image/png',width:100,height:100,altText:'Approved description'}});
test('image plan is canonical, detached and deeply frozen',()=>{
  const input=fixture(),plan=parseImagePlan(input),hash=imagePlanHash(plan);
  assert.equal(imagePlanHash({...input,image:{...input.image}}),hash);
  assert.equal(imagePlanHash({...input,image:{altText:input.image.altText,...Object.fromEntries(Object.entries(input.image).filter(([k])=>k!=='altText'))}}),hash);
  assert.ok(Object.isFrozen(plan));assert.ok(Object.isFrozen(plan.image));
  input.image.altText='changed';assert.equal(plan.image.altText,'Approved description');
  assert.equal(assertApprovedImagePlan(plan,hash,bytes,1000).planId,p);
});
test('every approved field and exact bytes are integrity-bound',()=>{
  const input=fixture(),hash=imagePlanHash(input);
  const changes=[
    {...input,text:'edited'},{...input,accountId:'linkedin-personal:'+'b'.repeat(64)},
    {...input,draftId:a},{...input,planId:a},{...input,expiresAt:3000},
    ...Object.entries({assetId:d,sha256:'f'.repeat(64),byteLength:bytes.length+1,mime:'image/jpeg',width:101,height:101,altText:'edited'}).map(([k,v])=>({...input,image:{...input.image,[k]:v}}))
  ];
  for(const changed of changes){assert.notEqual(imagePlanHash(changed),hash);assert.throws(()=>assertApprovedImagePlan(changed,hash,bytes,1000));}
  const altered=Buffer.from(bytes);altered[0]^=1;
  assert.throws(()=>assertApprovedImagePlan(input,hash,altered,1000));
  assert.throws(()=>assertApprovedImagePlan(input,hash,bytes.subarray(1),1000));
  assert.throws(()=>assertApprovedImagePlan(input,hash,bytes,2000));
  assert.throws(()=>assertApprovedImagePlan(input,hash,bytes,NaN));
});
test('invalid descriptors and plan fields fail closed',()=>{
  const input=fixture();
  for(const image of [
    {...input.image,byteLength:MAX_IMAGE_BYTES+1},{...input.image,width:MAX_IMAGE_PIXELS,height:2},
    {...input.image,width:0},{...input.image,height:1.5},{...input.image,mime:'image/gif'},
    {...input.image,sha256:'invalid'},{...input.image,altText:'a'.repeat(1001)},
    {...input.image,altText:'bad\u0000'},{...input.image,remoteUrl:'https://example.com/image'}
  ])assert.throws(()=>parseImageDescriptor(image));
  for(const changed of [
    {...input,workspaceId:'other'},{...input,schema:'text-v1'},{...input,revision:2},
    {...input,text:''},{...input,text:'a'.repeat(3001)},{...input,visibility:'CONNECTIONS'},
    {...input,approved:true},{...input,image:{...input.image,owner:'foreign'}}
  ])assert.throws(()=>parseImagePlan(changed));
});
test('image hash is domain-separated; historical text hash algorithm is unchanged',()=>{
  const input=fixture();
  const textFields={id:p,accountId:account,revision:1,text:input.text,visibility:'PUBLIC' as const,expiresAt:input.expiresAt};
  const old=createHash('sha256').update(JSON.stringify([input.workspaceId,d,p,account,1,input.text,'PUBLIC',input.expiresAt])).digest('hex');
  assert.equal(publicationPlanHash(input.workspaceId,d,textFields),old);
  assert.notEqual(imagePlanHash(input),old);
});
