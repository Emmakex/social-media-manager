// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash,randomUUID } from 'node:crypto';
import { ImageDraftStore,type ImageDraftRecord } from '../src/storage/image-draft-storage.ts';
import { LinkedInImageDraftService } from '../src/service/linkedin-image-drafts.ts';
import type { Context } from '../src/service/publication-service.ts';
const ctx:Context={actorId:'smm-owner',workspaceId:'smm-owner-workspace',channel:'mcp'};
function fixture(){
  let now=1000,account='linkedin-personal:'+'a'.repeat(64),bytes=Buffer.from('synthetic normalized bytes');
  const docs=new Map<string,ImageDraftRecord>();
  const image={assetId:randomUUID(),sha256:createHash('sha256').update(bytes).digest('hex'),byteLength:bytes.length,mime:'image/png' as const,width:1,height:1,altText:'Alt'};
  const store=new ImageDraftStore({
    async insertOne(r){if(docs.has(r._id))throw Error('duplicate');docs.set(r._id,structuredClone(r));},
    async findOne(w,d){const r=docs.get(d);return r&&r.workspaceId===w?structuredClone(r):null;}
  },()=>now);
  const service=new LinkedInImageDraftService({drafts:store,now:()=>now,resolveAccount:async()=>account,assets:{
    async read(w,a){assert.equal(w,ctx.workspaceId);assert.equal(a,image.assetId);return {meta:{schema:'private-image-v1',workspaceId:w,createdAt:1000,expiresAt:2000,image},bytes};}
  }});
  return {service,store,docs,image,expire:()=>{now=2000;},changeAccount:()=>{account='linkedin-personal:'+'b'.repeat(64);},changeBytes:()=>{bytes=Buffer.alloc(bytes.length);}};
}
test('image draft is immutable, review-only and bounded by asset lifetime',async()=>{
  const f=fixture(),v=await f.service.create(ctx,'Exact text',f.image.assetId);
  assert.equal(v.expiresAt,2000);assert.equal(v.executionEligible,false);assert.equal(v.publicationEnabled,false);
  assert.equal(v.text,'Exact text');assert.deepEqual(v.image,f.image);
  assert.deepEqual(await f.service.preview(ctx,v.draftId,v.planId),v);
  const r=f.docs.get(v.draftId)!;assert.equal(r.purgeAt.getTime(),v.expiresAt);
  assert.equal(r.executionEligible,false);assert.equal(Object.hasOwn(r,'bytes'),false);
  await assert.rejects(f.store.create(r.plan));
  await assert.rejects(f.service.preview(ctx,v.draftId,randomUUID()));
  assert.equal(await f.store.read('foreign',v.draftId,v.planId),null);
  f.expire();assert.equal(await f.store.read(ctx.workspaceId,v.draftId,v.planId),null);
  await assert.rejects(f.service.preview(ctx,v.draftId,v.planId));
});
test('foreign caller, changed account, bytes, plan hash or expiry metadata fail closed',async()=>{
  for(const mode of ['account','bytes','hash','expiry','execution']){
    const f=fixture();
    await assert.rejects(f.service.create({...ctx,channel:'owner-ui'},'text',f.image.assetId));
    await assert.rejects(f.service.create(ctx,'',f.image.assetId));
    const v=await f.service.create(ctx,'Exact text',f.image.assetId);
    const r=f.docs.get(v.draftId)!;
    if(mode==='account')f.changeAccount();
    if(mode==='bytes')f.changeBytes();
    if(mode==='hash')r.hash='f'.repeat(64);
    if(mode==='expiry')r.purgeAt=new Date(3000);
    if(mode==='execution')Object.assign(r,{executionEligible:true});
    await assert.rejects(f.service.preview(ctx,v.draftId,v.planId));
  }
});
