// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer,request} from 'node:http';
import { dispatchOwner,isOwnerRoute,stripOwnerCookie } from '../src/runtime/owner-ingress.ts';
import type { OwnerWeb } from '../src/runtime/owner-web.ts';
import { assertDurableLedger,parseReviewDatabaseUri } from '../src/storage/linkedin-review-storage.ts';
import type { Collection } from 'mongodb';
import type { ApprovalRecord } from '../src/storage/linkedin-approval-ledger.ts';
test('exact owner routes and browser cookie never forwarded to issuer',()=>{
  assert.equal(isOwnerRoute('GET','/owner/review?draftId=x'),true);
  assert.equal(isOwnerRoute('POST','/owner/approve'),true);
  for(const [m,u] of [['GET','/owner/approve'],['POST','/owner/login?x=1'],['GET','/owner/review'],['POST','/owner/apply']])assert.equal(isOwnerRoute(m,u),false);
  assert.equal(stripOwnerCookie('KC_RESTART=x; __Host-smm-owner=secret; AUTH_SESSION_ID=y'),'KC_RESTART=x; AUTH_SESSION_ID=y');
  assert.equal(stripOwnerCookie('__Host-smm-owner=secret'),undefined);
  assert.equal(stripOwnerCookie('KC_RESTART=x; __Host-smm-image-owner=synthetic; __Host-smm-owner=synthetic'),'KC_RESTART=x');
});
test('owner HTTP dispatch rejects bearer, duplicate origin and oversized input before handler',async()=>{
  let calls=0;
  const web={handle:async()=>{calls++;return {status:200,headers:{'cache-control':'no-store'},body:'ok'};}} as unknown as OwnerWeb;
  const server=createServer((req,res)=>{void dispatchOwner(req,res,web).catch(()=>{res.statusCode=500;res.end();});});
  await new Promise<void>(ok=>server.listen(0,'127.0.0.1',ok));
  const a=server.address();assert.ok(a&&typeof a!=='string');
  const call=(headers:Record<string,string|string[]>,body='')=>new Promise<number>((ok,fail)=>{
    const req=request({hostname:'127.0.0.1',port:a.port,path:'/owner/login',method:'POST',headers:{'content-length':String(Buffer.byteLength(body)),...headers}},res=>{res.resume();res.on('end',()=>ok(res.statusCode!));});req.on('error',fail);req.end(body);
  });
  try{
    assert.equal(await call({authorization:'Bearer synthetic'}),400);
    assert.equal(await call({origin:['https://social.kairoseth.com','https://other.example']}),400);
    assert.equal(await call({},'x'.repeat(4097)),400);assert.equal(calls,0);
    assert.equal(await call({origin:'https://social.kairoseth.com'}),200);assert.equal(calls,1);
  }finally{await new Promise<void>(ok=>server.close(()=>ok()));}
});
test('approval database requires durable index and separate least privilege URI',async()=>{
  const u='mongodb://smm_review_writer:'+'a'.repeat(64)+'@127.0.0.1:27018/smm_owner_approvals';
  assert.equal(parseReviewDatabaseUri(u),u);assert.throws(()=>parseReviewDatabaseUri(u.replace('smm_owner_approvals','smm_owner_drafts')));
  let indexes:unknown[]=[{name:'_id_',key:{_id:1}}];
  const c={listIndexes:()=>({toArray:async()=>indexes})} as unknown as Collection<ApprovalRecord>;
  await assertDurableLedger(c);indexes.push({name:'ttl',key:{expiresAt:1},expireAfterSeconds:0});await assert.rejects(assertDurableLedger(c));
  indexes=[];await assert.rejects(assertDurableLedger(c));
});
