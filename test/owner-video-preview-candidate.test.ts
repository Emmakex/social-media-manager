// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { OwnerVideoPreviewCandidate,parsePreviewRange } from '../src/runtime/owner-video-preview-candidate.ts';
import { OwnerVideoReviewService } from '../src/service/owner-video-review.ts';
import { OwnerSessions,scopedOwnerSession } from '../src/runtime/owner-session.ts';
import type { Context } from '../src/service/publication-service.ts';
const c:Context={actorId:'smm-owner',workspaceId:'smm-owner-workspace',channel:'owner-ui'};
const i={accountId:'linkedin-personal:'+'a'.repeat(64),owner:'urn:li:person:fixture'};
const p={schema:'linkedin-single-video-v1',workspaceId:c.workspaceId,draftId:'12345678-1234-4234-8234-123456789abc',planId:'22345678-1234-4234-8234-123456789abc',accountId:i.accountId,revision:1,title:'Video',text:'Texto completo',visibility:'PUBLIC',expiresAt:2000,video:{sha256:'b'.repeat(64),byteLength:32}};
test('strict single ranges have bounded output',()=>{
  assert.deepEqual(parsePreviewRange('bytes=0-',160*1024*1024),{first:0,last:4*1024*1024-1});
  assert.deepEqual(parsePreviewRange('bytes=30-999',32),{first:30,last:31});
  for(const s of ['bytes=-10','bytes=0-1,2-3','bytes=32-','bytes=5-3','bytes=00-1',''])assert.throws(()=>parsePreviewRange(s,32));
});
test('private range requires current owner session and exact review, rechecks after broker read',async()=>{
  let now=1000,reads=0,plan={...p},expireDuringRead=false;
  const sessions=scopedOwnerSession(new OwnerSessions(async()=>true,()=>now),'video-review');
  const token=await sessions.login('f'.repeat(64));assert.ok(token);
  const svc=new OwnerVideoReviewService({sessions,now:()=>now,readPlan:async()=>plan,resolveIdentity:async()=>i,
    readUploadedReceipt:async()=>({owner:i.owner,video:'urn:li:video:fixture',...p.video,parts:1}),recordReview:async()=>{}});
  const v=await svc.review(c,token,p.draftId,p.planId);
  const preview=new OwnerVideoPreviewCandidate(svc,async(d,first,last)=>{reads++;assert.deepEqual(d,p.video);if(expireDuringRead)now=2000;return Buffer.alloc(last-first+1,7);});
  const q={context:c,token,draftId:p.draftId,planId:p.planId,hash:v.hash,range:'bytes=0-15',signal:new AbortController().signal};
  await assert.rejects(preview.range({...q,token:'e'.repeat(64)}));
  await assert.rejects(preview.range({...q,context:{...c,channel:'mcp'}}));
  await assert.rejects(preview.range({...q,hash:'d'.repeat(64)}));
  assert.equal(reads,0);
  const r=await preview.range(q);assert.equal(r.status,206);assert.equal(r.headers['content-range'],'bytes 0-15/32');assert.equal(r.headers['cache-control'],'private, no-store');assert.deepEqual(r.body,Buffer.alloc(16,7));
  plan={...p,text:'changed'};await assert.rejects(preview.range(q));assert.equal(reads,1);
  plan={...p};expireDuringRead=true;await assert.rejects(preview.range(q));assert.equal(reads,2);
});
