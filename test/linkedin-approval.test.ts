// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {ApprovalLedger,type ApprovalPort,type ApprovalRecord} from '../src/storage/linkedin-approval-ledger.ts';
import {LinkedInApprovalService} from '../src/service/linkedin-approval.ts';
import {publicationPlanHash,type Aggregate,type StoredPlan} from '../src/storage/mongo-publication.ts';
import {renderOwnerReview} from '../src/runtime/owner-review.ts';
import type {Context,Outcome} from '../src/service/publication-service.ts';
const mcp:Context={actorId:'smm-owner',workspaceId:'smm-owner-workspace',channel:'mcp'},ui:Context={...mcp,channel:'owner-ui'};
function fixture(){
  let now=1000,calls=0,failFinish=false,account='linkedin-personal:'+'a'.repeat(64),result:Outcome={state:'accepted',providerId:'urn:li:share:123'};
  const draftId=randomUUID(),planId=randomUUID();
  const fields={id:planId,accountId:account,revision:1,text:'Exact <script>alert(1)</script>',visibility:'PUBLIC' as const,expiresAt:2000};
  const p:StoredPlan={...fields,hash:publicationPlanHash(mcp.workspaceId,draftId,fields),state:'planned'};
  const d:Aggregate={_id:draftId,workspaceId:mcp.workspaceId,revision:1,text:p.text,plans:[p]};
  const docs=new Map<string,ApprovalRecord>();
  const port:ApprovalPort={
    async insertOne(doc){if(docs.has(doc._id))throw Error('duplicate');docs.set(doc._id,structuredClone(doc));},
    async findOne(f){const doc=docs.get(String(f._id));return doc&&Object.entries(f).every(([k,v])=>doc[k as keyof ApprovalRecord]===v)?structuredClone(doc):null;},
    async updateOne(f,u){const doc=docs.get(String(f._id));if(!doc||!Object.entries(f).every(([k,v])=>{const x=doc[k as keyof ApprovalRecord];return v&&typeof v==='object'&&'$eq'in v&&'$gt'in v?x===v.$eq&&typeof x==='number'&&x>Number(v.$gt):x===v;}))return {modifiedCount:0};
      if(failFinish&&doc.state==='submitting')throw Error('disk');
      Object.assign(doc,u.$set);return {modifiedCount:1};}
  };
  const make=()=>new LinkedInApprovalService({drafts:{read:async()=>structuredClone(d)},ledger:new ApprovalLedger(port),resolveAccount:async()=>account,now:()=>now,submit:async(s)=>{calls++;assert.equal(s.text,p.text);return result;}});
  return {service:make(),make,d,p,docs,draftId,planId,args:[draftId,planId,p.hash] as const,calls:()=>calls,expire:()=>{now=2000;},change:()=>{account='linkedin-personal:'+'b'.repeat(64);},unknown:()=>{result={state:'unknown'};},fail:()=>{failFinish=true;}};
}
test('independent owner review and exact approval; ledger contains no post body',async()=>{
  const f=fixture();await assert.rejects(f.service.approve(mcp,...f.args));await assert.rejects(f.service.apply(mcp,...f.args));
  await assert.rejects(f.service.approve(ui,f.draftId,f.planId,'b'.repeat(64)));
  const review=await f.service.review(ui,f.draftId,f.planId);assert.equal(review.text,f.p.text);
  await f.service.approve(ui,...f.args);
  assert.equal(JSON.stringify([...f.docs.values()]).includes(f.p.text),false);
  await assert.rejects(f.service.approve(ui,...f.args));
  const results=await Promise.allSettled([f.service.apply(mcp,...f.args),f.make().apply(mcp,...f.args)]);
  assert.equal(results.filter(x=>x.status==='fulfilled').length,1);assert.equal(f.calls(),1);
  f.expire();assert.equal((await f.make().receipt(mcp,f.draftId,f.planId)).providerId,'urn:li:share:123');
});
test('expiry, tampering, changed binding and foreign context fail closed',async()=>{
  const f=fixture();await f.service.approve(ui,...f.args);
  await assert.rejects(f.service.apply({...mcp,workspaceId:'other'},...f.args));
  f.d.text='tampered';await assert.rejects(f.service.apply(mcp,...f.args));f.d.text=f.p.text;
  f.change();await assert.rejects(f.service.apply(mcp,...f.args));
  f.expire();await assert.rejects(f.service.apply(mcp,...f.args));assert.equal(f.calls(),0);
});
test('unknown outcome and failed receipt persistence cannot cause retry',async()=>{
  for(const fail of [false,true]){const f=fixture();await f.service.approve(ui,...f.args);f.unknown();if(fail)f.fail();
    const r=await f.service.apply(mcp,...f.args);assert.equal(r.state,'unknown');await assert.rejects(f.make().apply(mcp,...f.args));assert.equal(f.calls(),1);
    assert.equal((await f.make().receipt(mcp,f.draftId,f.planId)).reconciliationRequired,true);}
});
test('owner review HTML escapes text, uses POST and explicit confirmation; no script or auto submit',async()=>{
  const f=fixture(),p=await f.service.review(ui,f.draftId,f.planId);
  const html=renderOwnerReview(p,'c'.repeat(64));assert.ok(html.includes('&lt;script&gt;'));assert.ok(!html.includes('<script>'));assert.ok(html.includes('method="post"'));assert.ok(html.includes('name="confirm"'));assert.ok(html.includes('name="csrf"'));
  assert.throws(()=>renderOwnerReview(p,'invalid'));
});
