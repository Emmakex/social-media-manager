// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { VideoDraftStore,type VideoDraftRecord,type VideoDraftPort } from '../src/storage/video-draft-storage.ts';
import { type VideoReviewRecord,type VideoReviewPort } from '../src/storage/video-review-ledger.ts';
import { createOwnerVideoReviewComposition } from '../src/service/owner-video-composition.ts';
import { OwnerSessions } from '../src/runtime/owner-session.ts';
const workspace='smm-owner-workspace',accountId='linkedin-personal:'+'a'.repeat(64),owner='urn:li:person:fixture';
const password='f'.repeat(64),origin='https://social.kairoseth.com';
function fixture(){
  let now=1000,stored:VideoDraftRecord|null=null,review:VideoReviewRecord|null=null,reads=0;
  const draftPort:VideoDraftPort={async insertOne(r){if(stored)throw Error('duplicate');stored=r;},async findOne(){return stored;}};
  const reviewPort:VideoReviewPort={async insertOne(r){if(review)throw Error('duplicate');review=r;},async findOne(){return review;}};
  const sessions=new OwnerSessions(async p=>p===password,()=>now);
  const plan={schema:'linkedin-single-video-v1',workspaceId:workspace,draftId:randomUUID(),planId:randomUUID(),accountId,
    revision:1,title:'Escenora | Video',text:'Texto completo\n\n#Escenora',visibility:'PUBLIC',expiresAt:2000,video:{sha256:'b'.repeat(64),byteLength:32}};
  const store=new VideoDraftStore(draftPort,()=>now);
  const compose=createOwnerVideoReviewComposition({sessions,draftPort,reviewPort,now:()=>now,
    resolveIdentity:async()=>({accountId,owner}),readUploadedReceipt:async(_owner,d)=>({owner,...d,video:'urn:li:video:fixture',parts:1}),
    readRange:async(d,first,last)=>{reads++;assert.deepEqual(d,plan.video);return Buffer.alloc(last-first+1,7);}});
  return {plan,store,compose,sessions,expire:()=>{now=2000;},review:()=>review,reads:()=>reads,corrupt:()=>{if(stored)stored.hash='0'.repeat(64);}};
}
test('immutable video drafts reject duplicate, wrong workspace or plan, tampering and expired records',async()=>{
  const f=fixture(),p=f.plan;
  await f.store.create(p);await assert.rejects(f.store.create(p));
  assert.equal(await f.store.read('other',p.draftId,p.planId),null);
  assert.equal(await f.store.read(workspace,p.draftId,randomUUID()),null);
  assert.equal((await f.store.read(workspace,p.draftId,p.planId))?.text,p.text);
  f.corrupt();assert.equal(await f.store.read(workspace,p.draftId,p.planId),null);
  const g=fixture();await g.store.create(g.plan);g.expire();assert.equal(await g.store.read(workspace,g.plan.draftId,g.plan.planId),null);
});
test('review-only composition binds shared login, immutable draft, uploaded receipt, private range and durable review',async()=>{
  const f=fixture(),p=f.plan;await f.store.create(p);
  assert.equal(f.compose.publicationEnabled,false);
  assert.deepEqual(Object.keys(f.compose).sort(),['handle','publicationEnabled']);
  const ids={draftId:p.draftId,planId:p.planId},url='/owner/video/review?'+new URLSearchParams(ids);
  const post=(path:string,fields:Record<string,string>,cookie?:string)=>f.compose.handle({method:'POST',url:path,origin,
    contentType:'application/x-www-form-urlencoded',body:new URLSearchParams(fields).toString(),cookie});
  const login=await post('/owner/video/login',{...ids,password});assert.equal(login.status,303);
  const cookie=(login.headers as Record<string,string>)['set-cookie'].split(';')[0];
  const page=await f.compose.handle({method:'GET',url,cookie});assert.equal(page.status,200);
  const html=String(page.body);assert.ok(html.includes(p.text));assert.ok(html.includes('<video controls'));
  const hash=/name="hash" value="([a-f0-9]{64})"/.exec(html)?.[1],csrf=/name="csrf" value="([a-f0-9]{64})"/.exec(html)?.[1];assert.ok(hash&&csrf);
  const media='/owner/video/media?'+new URLSearchParams({...ids,hash});
  const request={method:'GET',url:media,range:'bytes=0-15',signal:new AbortController().signal};
  assert.equal((await f.compose.handle(request)).status,403);assert.equal(f.reads(),0);
  const range=await f.compose.handle({...request,cookie});assert.equal(range.status,206);assert.deepEqual(range.body,Buffer.alloc(16,7));
  assert.equal((await post('/owner/video/approve',{...ids,hash,csrf,confirm:'yes'},cookie)).status,200);
  assert.equal(f.review()?.executionEligible,false);
  assert.equal((await post('/owner/video/publish',{...ids,hash},cookie)).status,403);
  f.expire();assert.equal((await f.compose.handle({...request,cookie})).status,409);
});
