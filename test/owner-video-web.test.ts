// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { OwnerVideoReviewService } from '../src/service/owner-video-review.ts';
import { OwnerVideoWeb } from '../src/runtime/owner-video-web.ts';
import { OwnerSessions,scopedOwnerSession } from '../src/runtime/owner-session.ts';
import { VideoReviewLedger,type VideoReviewRecord } from '../src/storage/video-review-ledger.ts';
const origin='https://social.kairoseth.com',password='f'.repeat(64);
const ids={draftId:'12345678-1234-4234-8234-123456789abc',planId:'22345678-1234-4234-8234-123456789abc'};
const identity={accountId:'linkedin-personal:'+'a'.repeat(64),owner:'urn:li:person:fixture'};
const p={schema:'linkedin-single-video-v1',workspaceId:'smm-owner-workspace',...ids,accountId:identity.accountId,revision:1,title:'<script>Title</script>',text:'Escenora | producción\n\n#Escenora',visibility:'PUBLIC',expiresAt:2000,video:{sha256:'b'.repeat(64),byteLength:32}};
test('review-only web and durable port: private preview, one-use evidence and no publication',async()=>{
  let now=1000,reads=0;
  const records=new Map<string,VideoReviewRecord>();
  const ledger=new VideoReviewLedger({async insertOne(r){if(records.has(r._id))throw Error('duplicate');records.set(r._id,r);},
    async findOne(w,d,id){const r=records.get(id);return r&&r.workspaceId===w&&r.draftId===d?r:null;}});
  const sessions=scopedOwnerSession(new OwnerSessions(async s=>s===password,()=>now),'video-review');
  const service=new OwnerVideoReviewService({sessions,now:()=>now,readPlan:async()=>{reads++;return p;},resolveIdentity:async()=>identity,
    readUploadedReceipt:async()=>({owner:identity.owner,video:'urn:li:video:fixture',...p.video,parts:1}),recordReview:e=>ledger.record(e)});
  const web=new OwnerVideoWeb(sessions,service),url='/owner/video/review?'+new URLSearchParams(ids);
  const post=(path:string,fields:Record<string,string>,cookie?:string,requestOrigin=origin)=>web.handle({method:'POST',url:path,origin:requestOrigin,cookie,contentType:'application/x-www-form-urlencoded',body:new URLSearchParams(fields).toString()});
  const login=await web.handle({method:'GET',url});assert.equal(login.status,200);assert.equal(reads,0);assert.ok(!login.body.includes(p.text));
  assert.equal((await web.handle({method:'GET',url:url+'&next=evil'})).status,403);
  assert.equal((await post('/owner/video/login',{...ids,password},undefined,'https://evil.example')).status,403);
  const l=await post('/owner/video/login',{...ids,password});assert.equal(l.status,303);
  const cookie=(l.headers as Record<string,string>)['set-cookie'].split(';')[0];
  const view=await web.handle({method:'GET',url,cookie});assert.equal(view.status,200);assert.ok(view.body.includes(p.text));assert.ok(view.body.includes('&lt;script&gt;Title&lt;/script&gt;'));assert.ok(!view.body.includes('<script>'));
  const hash=/name="hash" value="([a-f0-9]{64})"/.exec(view.body)?.[1],csrf=/name="csrf" value="([a-f0-9]{64})"/.exec(view.body)?.[1];assert.ok(hash&&csrf);
  const fields={...ids,hash,csrf,confirm:'yes'};
  assert.equal((await post('/owner/video/approve',fields)).status,403);
  assert.equal((await post('/owner/video/approve',fields,cookie,'https://evil.example')).status,403);
  assert.equal((await post('/owner/video/approve',{...fields,extra:'publish'},cookie)).status,403);
  assert.equal((await post('/owner/video/approve',fields,cookie)).status,200);
  assert.equal((await post('/owner/video/approve',fields,cookie)).status,409);
  assert.equal(records.size,1);
  const rec=await ledger.receipt(p.workspaceId,ids.draftId,ids.planId);assert.equal(rec.hash,hash);assert.equal(rec.executionEligible,false);
  assert.ok(!JSON.stringify([...records.values()]).includes(p.text));
  now=2000;assert.equal((await web.handle({method:'GET',url,cookie})).status,409);
  assert.equal((await ledger.receipt(p.workspaceId,ids.draftId,ids.planId)).state,'reviewed');
});
