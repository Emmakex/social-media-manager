// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { parseImagePlan,imagePlanHash } from '../src/core/linkedin-image-plan.ts';
import { ImageExecutionLedger,type ImageExecutionGrant,type ImageExecutionRecord,type ImageExecutionPort } from '../src/storage/image-execution-ledger.ts';
import type { ImageReviewRecord } from '../src/storage/image-review-ledger.ts';
const now=1700000000000,epoch='e'.repeat(64),workspace='smm-owner-workspace';
function fixture(){
  const p=parseImagePlan({schema:'linkedin-single-image-v1',workspaceId:workspace,draftId:randomUUID(),planId:randomUUID(),
    accountId:'linkedin-personal:'+'a'.repeat(64),revision:1,text:'Exact private text',visibility:'PUBLIC',expiresAt:now+120000,
    image:{assetId:randomUUID(),sha256:'b'.repeat(64),byteLength:40,mime:'image/jpeg',width:16,height:16,altText:'Exact private ALT'}});
  const hash=imagePlanHash(p);
  const review:ImageReviewRecord={_id:p.planId,draftId:p.draftId,workspaceId:workspace,accountId:p.accountId,approvedBy:'smm-owner',
    hash,imageSha256:p.image.sha256,approvedAt:now-1000,expiresAt:p.expiresAt,schema:'linkedin-image-review-v1',state:'reviewed',executionEligible:false};
  const grant:ImageExecutionGrant={schema:'image-execution-grant-v1',grantId:randomUUID(),epoch,approvedBy:'smm-owner',
    workspaceId:workspace,draftId:p.draftId,planId:p.planId,accountId:p.accountId,hash,imageSha256:p.image.sha256,
    version:'202610',issuedAt:now-500,expiresAt:now+60000};
  const records=new Map<string,ImageExecutionRecord>();
  const port:ImageExecutionPort={
    async insertOne(r){if(records.has(r._id))throw Error('duplicate');records.set(r._id,structuredClone(r));},
    async compareAndAdvance(previous,next){const r=records.get(previous._id);if(JSON.stringify(r)!==JSON.stringify(previous))return false;records.set(next._id,structuredClone(next));return true;},
    async findOne(w,d,id){const r=records.get(id);return r&&r.workspaceId===w&&r.draftId===d?structuredClone(r):null;}
  };
  return {p,review,grant,records,port,ledger:new ImageExecutionLedger(port)};
}
test('image execution claim is separate from review, atomically unique and survives a new ledger instance',async()=>{
  const f=fixture();
  await assert.rejects(f.ledger.claim(f.p,f.review,{...f.grant,hash:'f'.repeat(64)},epoch,now));
  await assert.rejects(f.ledger.claim(f.p,f.review,f.grant,'f'.repeat(64),now));
  await assert.rejects(f.ledger.claim(f.p,{...f.review,accountId:'other'},f.grant,epoch,now));
  await assert.rejects(f.ledger.claim(f.p,f.review,{...f.grant,expiresAt:now},epoch,now));
  await assert.rejects(f.ledger.claim(f.p,f.review,f.review as unknown as ImageExecutionGrant,epoch,now));
  assert.equal(f.records.size,0);
  const results=await Promise.allSettled([f.ledger.claim(f.p,f.review,f.grant,epoch,now),f.ledger.claim(f.p,f.review,f.grant,epoch,now)]);
  assert.equal(results.filter(x=>x.status==='fulfilled').length,1);
  const another=new ImageExecutionLedger(f.port);
  await assert.rejects(another.claim(f.p,f.review,{...f.grant,grantId:randomUUID()},epoch,now));
  const view=await another.receipt(workspace,f.p.draftId,f.p.planId);
  assert.equal(view.state,'claimed');assert.equal(view.reconciliationRequired,true);assert.equal(view.retryAllowed,false);
  assert.ok(!JSON.stringify([...f.records.values()]).includes(f.p.text));
  assert.ok(!JSON.stringify([...f.records.values()]).includes(f.p.image.altText));
});
test('durable stages enforce CAS, image ID, fresh readiness and private provider receipt after expiry',async()=>{
  const f=fixture();let c=await f.ledger.claim(f.p,f.review,f.grant,epoch,now);
  await assert.rejects(f.ledger.advance(c,{stage:'submitting'},now));
  const original=c;c=await f.ledger.advance(c,{stage:'registering'},now+1);
  await assert.rejects(f.ledger.advance(original,{stage:'registering'},now+1));
  await assert.rejects(f.ledger.advance(c,{stage:'registered',imageUrn:'https://invalid.example'},now+2));
  c=await f.ledger.advance(c,{stage:'registered',imageUrn:'urn:li:image:PRIVATE_IMAGE'},now+2);
  for(const [stage,t] of [['uploading',3],['uploaded',4],['checking',5],['available',6]] as const)c=await f.ledger.advance(c,{stage},now+t);
  await assert.rejects(f.ledger.advance(c,{stage:'submitting'},now+30007));
  await assert.rejects(f.ledger.advance(c,{stage:'submitting'},f.grant.expiresAt));
  c=await f.ledger.advance(c,{stage:'submitting'},now+7);
  await assert.rejects(f.ledger.advance(c,{stage:'accepted',providerId:'urn:li:image:WRONG'},now+8));
  c=await f.ledger.advance(c,{stage:'accepted',providerId:'urn:li:share:123'},f.grant.expiresAt+1);
  const receipt=await f.ledger.receipt(workspace,f.p.draftId,f.p.planId);
  assert.equal(receipt.state,'accepted');assert.equal(receipt.providerIdKnown,true);assert.equal(receipt.verified,false);
  assert.equal(receipt.reconciliationRequired,true);assert.equal(receipt.publicationEnabled,false);
  assert.ok(!JSON.stringify(receipt).includes('urn:li:'));
  assert.equal(c.providerId,'urn:li:share:123');
  await assert.rejects(f.ledger.advance(c,{stage:'unknown'},c.updatedAt+1));
  await assert.rejects(f.ledger.receipt('foreign',f.p.draftId,f.p.planId));
});
test('uncertain claim or transition is never reclaimed, terminal unknown cannot reopen',async()=>{
  const f=fixture();
  const unreliable=new ImageExecutionLedger({...f.port,async insertOne(r){await f.port.insertOne(r);throw Error('lost acknowledgement');}});
  await assert.rejects(unreliable.claim(f.p,f.review,f.grant,epoch,now));
  await assert.rejects(f.ledger.claim(f.p,f.review,f.grant,epoch,now));
  const c=[...f.records.values()][0];
  const ended=await f.ledger.advance(c,{stage:'unknown'},now+1);
  assert.equal((await f.ledger.receipt(workspace,f.p.draftId,f.p.planId)).reconciliationRequired,true);
  await assert.rejects(f.ledger.advance(ended,{stage:'registering'},now+2));
});
