// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { OwnerVideoReviewService,type VideoReviewEvidence } from '../src/service/owner-video-review.ts';
import { OwnerSessions,scopedOwnerSession } from '../src/runtime/owner-session.ts';
import type { Context } from '../src/service/publication-service.ts';
const context:Context={actorId:'smm-owner',workspaceId:'smm-owner-workspace',channel:'owner-ui'};
const identity={accountId:'linkedin-personal:'+'a'.repeat(64),owner:'urn:li:person:fixture'};
const initial={schema:'linkedin-single-video-v1',workspaceId:context.workspaceId,draftId:'12345678-1234-4234-8234-123456789abc',planId:'22345678-1234-4234-8234-123456789abc',accountId:identity.accountId,revision:1,title:'Escenora | Video',text:'Escenora | producción\n\n#Escenora',visibility:'PUBLIC',expiresAt:2000,video:{sha256:'b'.repeat(64),byteLength:32}};
async function fixture(){
  let now=1000,plan={...initial},receipt={owner:identity.owner,video:'urn:li:video:fixture',...initial.video,parts:1};
  const sessions=new OwnerSessions(async()=>true,()=>now),scope=scopedOwnerSession(sessions,'video-review'),token=await sessions.login('f'.repeat(64));
  if(!token)throw Error('fixture login failed');
  const records:VideoReviewEvidence[]=[];
  const svc=new OwnerVideoReviewService({sessions:scope,readPlan:async()=>plan,resolveIdentity:async()=>identity,readUploadedReceipt:async()=>receipt,
    recordReview:async(e)=>{if(records.some(r=>r.planId===e.planId))throw Error('duplicate');records.push(e);},now:()=>now});
  const review=()=>svc.review(context,token,plan.draftId,plan.planId);
  const approve=(r:Awaited<ReturnType<typeof review>>,confirm='yes')=>svc.approve(context,token,r.draftId,r.planId,r.hash,r.csrf,confirm);
  return {svc,token,sessions,scope,records,review,approve,changeText:()=>{plan={...plan,text:'modified'};},changeVideo:()=>{receipt={...receipt,video:'urn:li:video:other'};},expire:()=>{now=2000;}};
}
test('owner reviews exact text and uploaded digest; approval is one use and cannot publish',async()=>{
  const f=await fixture(),r=await f.review();
  assert.equal(r.text,initial.text);assert.equal(r.title,initial.title);assert.deepEqual(r.video,initial.video);
  assert.equal(r.publicationEnabled,false);
  await assert.rejects(f.approve(r,'no'));
  const a=await f.approve(r);
  assert.equal(a.state,'reviewed');assert.equal(a.executionEligible,false);
  assert.equal(f.records.length,1);assert.equal(f.records[0].hash,r.hash);
  assert.equal(f.records[0].executionEligible,false);
  await assert.rejects(f.approve(r));
  const second=await f.review();await assert.rejects(f.approve(second));
});
test('changed commentary, changed provider video, expired draft and non-owner channel are denied',async()=>{
  for(const change of ['changeText','changeVideo','expire'] as const){
    const f=await fixture(),r=await f.review();f[change]();await assert.rejects(f.approve(r));assert.equal(f.records.length,0);
  }
  const f=await fixture();
  await assert.rejects(f.svc.review({...context,channel:'mcp'},f.token,initial.draftId,initial.planId));
  await assert.rejects(f.svc.review({...context,actorId:'other'},f.token,initial.draftId,initial.planId));
});
test('existing text/image challenges cannot authorize a video review',async()=>{
  const f=await fixture(),r=await f.review();
  const b={draftId:r.draftId,planId:r.planId,hash:r.hash,expiresAt:r.expiresAt};
  for(const purpose of ['text-approval','image-review','image-execution'] as const){
    const other=scopedOwnerSession(f.sessions,purpose);
    const csrf=other.issue(f.token,b);
    await assert.rejects(f.approve({...r,csrf}));
  }
  assert.equal(f.records.length,0);
});
