// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { PublicationService } from '../src/service/publication-service.ts';
import { invokePublicationTool, toolSpecs } from '../src/mcp/publication-tools.ts';
import type { Context } from '../src/service/publication-service.ts';
import type { StoredPlan, Aggregate } from '../src/storage/mongo-publication.ts';

function fixture() {
  const p: StoredPlan = {id:'plan',accountId:'account',revision:1,text:'synthetic',visibility:'PUBLIC',expiresAt:100000,hash:'a'.repeat(64),state:'planned'};
  const d: Aggregate = {_id:'draft',workspaceId:'a',text:'synthetic',revision:1,plans:[p]};
  let calls=0, finishFails=false, enabled=true;
  const service = new PublicationService({
    role:async(w,a)=>w==='a'?(a==='owner'?'owner':a==='editor'?'editor':null):null,
    account:async(w,id)=>w==='a'&&id==='account'?{id,workspaceId:w,provider:'mock',enabled}:null,
    store:{
      create:async()=>structuredClone(d),
      read:async(w,id)=>w==='a'&&id==='draft'?structuredClone(d):null,
      plan:async()=>structuredClone(p),
      approve:async(_w,_d,_p,actor)=>{if(p.state!=='planned')throw Error('conflict');p.state='approved';p.approver=actor;},
      claim:async(_w,_d,_p,actor)=>{if(p.state!=='approved'||p.approver!==actor)throw Error('conflict');p.state='submitting';return 'claim';},
      finish:async(_w,_d,_p,_c,o)=>{if(finishFails)throw Error('storage error');p.state=o.state;if(o.state==='accepted')p.providerId=o.providerId;}
    },
    submitMock:async()=>{calls++;return {state:'accepted',providerId:'mock:receipt'};},
    now:()=>1000
  });
  const owner: Context={actorId:'owner',workspaceId:'a',channel:'mcp'};
  const editor: Context={actorId:'editor',workspaceId:'a',channel:'mcp'};
  const ui: Context={...owner,channel:'owner-ui'};
  const args={draftId:'draft',planId:'plan',hash:p.hash};
  return {service,owner,editor,ui,args,p,calls:()=>calls,failFinish:()=>{finishFails=true;},disable:()=>{enabled=false;}};
}
test('tool contract excludes approval and rejects identity or approval injected in args',async()=>{
  const f=fixture();
  assert.equal(Object.keys(toolSpecs).some(k=>k.includes('approve')),false);
  await assert.rejects(invokePublicationTool(f.service,f.owner,'social_approve',f.args));
  await assert.rejects(invokePublicationTool(f.service,f.owner,'social_apply_publish',{...f.args,approved:true}));
  await assert.rejects(invokePublicationTool(f.service,f.owner,'social_create_draft',{text:'synthetic',actorId:'owner'}));
  await assert.rejects(f.service.approveFromOwnerUi(f.owner,'draft','plan',f.p.hash));
  assert.equal(f.calls(),0);
});
test('owner UI approval and exact hash are necessary; one provider call only',async()=>{
  const f=fixture();
  await assert.rejects(f.service.apply(f.owner,'draft','plan',f.p.hash));
  await assert.rejects(f.service.approveFromOwnerUi({...f.editor,channel:'owner-ui'},'draft','plan',f.p.hash));
  await assert.rejects(f.service.approveFromOwnerUi(f.ui,'draft','plan','b'.repeat(64)));
  await f.service.approveFromOwnerUi(f.ui,'draft','plan',f.p.hash);
  await assert.rejects(f.service.apply(f.editor,'draft','plan',f.p.hash));
  const result=await invokePublicationTool(f.service,f.owner,'social_apply_publish',f.args);
  assert.deepEqual(result,{planId:'plan',state:'accepted',providerId:'mock:receipt',verified:false,simulation:true});
  await assert.rejects(f.service.apply(f.owner,'draft','plan',f.p.hash));
  assert.equal(f.calls(),1);
});
test('workspace mismatch and disabled account prevent submission',async()=>{
  const f=fixture();
  await assert.rejects(f.service.preview({...f.owner,workspaceId:'b'},'draft','plan'));
  await assert.rejects(f.service.plan(f.editor,'draft','other'));
  await f.service.approveFromOwnerUi(f.ui,'draft','plan',f.p.hash);
  f.disable();
  await assert.rejects(f.service.apply(f.owner,'draft','plan',f.p.hash));
  assert.equal(f.calls(),0);
});
test('receipt persistence failure keeps claim non-retryable',async()=>{
  const f=fixture();
  await f.service.approveFromOwnerUi(f.ui,'draft','plan',f.p.hash);
  f.failFinish();
  assert.deepEqual(await f.service.apply(f.owner,'draft','plan',f.p.hash),{planId:'plan',state:'unknown',verified:false,simulation:true,reconciliationRequired:true});
  assert.equal((await f.service.receipt(f.owner,'draft','plan')).state,'submitting');
  await assert.rejects(f.service.apply(f.owner,'draft','plan',f.p.hash));
  assert.equal(f.calls(),1);
});
