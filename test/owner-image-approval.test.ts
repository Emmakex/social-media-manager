// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { parseImagePlan,imagePlanHash } from '../src/core/linkedin-image-plan.ts';
import { OwnerSessions } from '../src/runtime/owner-session.ts';
import { ImageReviewLedger,type ImageReviewRecord } from '../src/storage/image-review-ledger.ts';
import { OwnerImageApprovalService } from '../src/service/owner-image-approval.ts';
import type { Context } from '../src/service/publication-service.ts';
const ui:Context={actorId:'smm-owner',workspaceId:'smm-owner-workspace',channel:'owner-ui'};
const mcp:Context={...ui,channel:'mcp'};
const bytes=Buffer.from('synthetic normalized bytes');
const account='linkedin-personal:'+'a'.repeat(64),password='b'.repeat(64);
const plan=parseImagePlan({schema:'linkedin-single-image-v1',workspaceId:ui.workspaceId,draftId:'12345678-1234-4234-8234-123456789abc',planId:'22345678-1234-4234-8234-123456789abc',accountId:account,revision:1,text:'Private text',visibility:'PUBLIC',expiresAt:2000,image:{assetId:'32345678-1234-4234-8234-123456789abc',sha256:createHash('sha256').update(bytes).digest('hex'),byteLength:bytes.length,mime:'image/png',width:1,height:1,altText:'Private alt'}});
async function fixture(){
  let now=1000,current=plan,accountId=account,asset=Buffer.from(bytes);
  const docs=new Map<string,ImageReviewRecord>();
  const sessions=new OwnerSessions(async p=>p===password,()=>now);
  const token=await sessions.login(password);assert.ok(token);
  const make=()=>new OwnerImageApprovalService({sessions,now:()=>now,readPlan:async()=>current,resolveAccount:async()=>accountId,
    assets:{read:async()=>({meta:{schema:'private-image-v1',workspaceId:ui.workspaceId,createdAt:1000,expiresAt:3000,image:plan.image},bytes:asset})},
    ledger:new ImageReviewLedger({async insertOne(r){if(docs.has(r._id))throw Error('duplicate');docs.set(r._id,structuredClone(r));},async findOne(w,d,p){const r=docs.get(p);return r&&r.workspaceId===w&&r.draftId===d?structuredClone(r):null;}})});
  const service=make();
  async function challenge(){
    const html=await service.review(ui,token!,plan.draftId,plan.planId);
    const csrf=/name="csrf" value="([a-f0-9]{64})"/.exec(html.body)?.[1];assert.ok(csrf);return csrf;
  }
  return {service,make,docs,token,challenge,changePlan:()=>{current=parseImagePlan({...plan,text:'Changed'});},changeAsset:()=>{asset=Buffer.alloc(bytes.length);},changeAccount:()=>{accountId='other';},expire:()=>{now=2000;}};
}
test('owner session binds exact image review; concurrent approvals create one review-only record',async()=>{
  const f=await fixture(),csrf=await f.challenge(),hash=imagePlanHash(plan);
  const args=[f.token,plan.draftId,plan.planId,hash,csrf,'yes'] as const;
  await assert.rejects(f.service.approve(mcp,...args));
  await assert.rejects(f.service.approve(ui,f.token,plan.draftId,plan.planId,hash,csrf,'no'));
  const r=await Promise.allSettled([f.service.approve(ui,...args),f.make().approve(ui,...args)]);
  assert.equal(r.filter(x=>x.status==='fulfilled').length,1);assert.equal(f.docs.size,1);
  const receipt=await f.make().receipt(mcp,plan.draftId,plan.planId);
  assert.equal(receipt.executionEligible,false);assert.equal(receipt.state,'reviewed');
  assert.equal(receipt.imageSha256,plan.image.sha256);
  const stored=JSON.stringify([...f.docs.values()]);
  assert.ok(!stored.includes(plan.text));assert.ok(!stored.includes(plan.image.altText));assert.ok(!stored.includes(bytes.toString()));
  await assert.rejects(f.service.receipt(ui,plan.draftId,plan.planId));
  await assert.rejects(f.service.receipt({...mcp,workspaceId:'foreign'},plan.draftId,plan.planId));
  const second=await f.challenge();
  await assert.rejects(f.service.approve(ui,f.token,plan.draftId,plan.planId,hash,second,'yes'));
  f.expire();assert.equal((await f.make().receipt(mcp,plan.draftId,plan.planId)).state,'reviewed');
});
test('changed plan, account, bytes, session, csrf or expiry cannot create evidence',async()=>{
  for(const mode of ['plan','asset','account','session','csrf','expiry']){
    const f=await fixture(),csrf=await f.challenge();
    if(mode==='plan')f.changePlan();if(mode==='asset')f.changeAsset();if(mode==='account')f.changeAccount();if(mode==='expiry')f.expire();
    await assert.rejects(f.service.approve(ui,mode==='session'?'invalid':f.token,plan.draftId,plan.planId,imagePlanHash(plan),mode==='csrf'?'f'.repeat(64):csrf,'yes'));
    assert.equal(f.docs.size,0);
  }
});
