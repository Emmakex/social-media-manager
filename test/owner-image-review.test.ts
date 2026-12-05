// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { parseImagePlan,imagePlanHash } from '../src/core/linkedin-image-plan.ts';
import { loadOwnerImageReview,renderOwnerImageReview } from '../src/runtime/owner-image-review.ts';
import type { Context } from '../src/service/publication-service.ts';
const bytes=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a6VEAAAAASUVORK5CYII=','base64');
const ctx:Context={actorId:'smm-owner',workspaceId:'smm-owner-workspace',channel:'owner-ui'};
const account='linkedin-personal:'+'a'.repeat(64),csrf='b'.repeat(64);
const plan=parseImagePlan({schema:'linkedin-single-image-v1',workspaceId:ctx.workspaceId,draftId:'12345678-1234-4234-8234-123456789abc',planId:'22345678-1234-4234-8234-123456789abc',accountId:account,revision:1,text:'<script>alert(1)</script>',visibility:'PUBLIC',expiresAt:2000,image:{assetId:'32345678-1234-4234-8234-123456789abc',sha256:createHash('sha256').update(bytes).digest('hex'),byteLength:bytes.length,mime:'image/png',width:1,height:1,altText:'" onerror="bad <tag>'}});
const fixture=()=>({meta:{schema:'private-image-v1' as const,workspaceId:ctx.workspaceId,createdAt:1000,expiresAt:3000,image:plan.image},bytes:Buffer.from(bytes)});
test('image review loads exact bound bytes and renders escaped accessible preview with no external requests',async()=>{
  const review=await loadOwnerImageReview(ctx,plan,account,{read:async(w,id)=>{assert.equal(w,ctx.workspaceId);assert.equal(id,plan.image.assetId);return fixture();}},()=>1000);
  assert.equal(review.hash,imagePlanHash(plan));
  const result=renderOwnerImageReview(review,csrf,1000);
  assert.equal(result.status,200);assert.equal(result.headers['cache-control'],'no-store');
  assert.match(result.headers['content-security-policy'],/default-src 'none'; img-src data:/);
  assert.equal(result.headers['referrer-policy'],'strict-origin');
  assert.match(result.body,/<meta name="referrer" content="strict-origin">/);
  assert.ok(result.body.includes('src="data:image/png;base64,'+bytes.toString('base64')+'"'));
  assert.ok(result.body.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.ok(result.body.includes('alt="&quot; onerror=&quot;bad &lt;tag&gt;"'));
  assert.ok(!result.body.includes('<script>'));assert.ok(!result.body.includes(' onerror="'));
  assert.match(result.body,/method="post" action="\/owner\/image\/approve"/);
  assert.match(result.body,/name="confirm" value="yes" required/);
  assert.ok(result.body.includes('name="hash" value="'+review.hash+'"'));
  assert.ok(result.body.includes('name="csrf" value="'+csrf+'"'));
  assert.ok(!result.body.includes('action="/owner/approve"'));
  assert.ok(!result.body.includes(account));
});
test('review rejects foreign context, wrong account, expiry and changed asset metadata or bytes',async()=>{
  let reads=0;const store={read:async()=>{reads++;return fixture();}};
  for(const c of [{...ctx,actorId:'foreign'},{...ctx,workspaceId:'foreign'},{...ctx,channel:'mcp' as const}])await assert.rejects(loadOwnerImageReview(c,plan,account,store,()=>1000));
  await assert.rejects(loadOwnerImageReview(ctx,plan,'other',store,()=>1000));
  await assert.rejects(loadOwnerImageReview(ctx,plan,account,store,()=>2000));
  assert.equal(reads,0);
  for(const record of [
    {...fixture(),bytes:Buffer.alloc(bytes.length)},
    {...fixture(),meta:{...fixture().meta,expiresAt:1999}},
    {...fixture(),meta:{...fixture().meta,workspaceId:'foreign'}},
    {...fixture(),meta:{...fixture().meta,image:{...plan.image,altText:'changed'}}}
  ])await assert.rejects(loadOwnerImageReview(ctx,plan,account,{read:async()=>record},()=>1000));
  let time=1000;
  await assert.rejects(loadOwnerImageReview(ctx,plan,account,{read:async()=>{time=2000;return fixture();}},()=>time));
});
test('render rejects changed plan hash, bytes, CSRF and elapsed expiry',()=>{
  const review={plan,hash:imagePlanHash(plan),bytes};
  assert.throws(()=>renderOwnerImageReview({...review,hash:'f'.repeat(64)},csrf,1000));
  assert.throws(()=>renderOwnerImageReview({...review,bytes:Buffer.alloc(bytes.length)},csrf,1000));
  assert.throws(()=>renderOwnerImageReview(review,'invalid',1000));
  assert.throws(()=>renderOwnerImageReview(review,csrf,2000));
});
