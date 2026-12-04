// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { MongoClient } from 'mongodb';
import { MongoPublicationStore } from '../src/storage/mongo-publication.ts';
import type { Aggregate } from '../src/storage/mongo-publication.ts';
import { assertDraftExpiry, expiringDraftStore, draftIndex, type ExpiringDraft } from '../src/storage/linkedin-draft-storage.ts';
import { ApprovalLedger, mongoApprovalPort, type ApprovalRecord, type ApprovalBinding } from '../src/storage/linkedin-approval-ledger.ts';
import { ImageReviewLedger,mongoImageReviewPort,IMAGE_REVIEW_COLLECTION,type ImageReviewRecord } from '../src/storage/image-review-ledger.ts';
import { parseImagePlan,imagePlanHash } from '../src/core/linkedin-image-plan.ts';
import { ImageDraftStore,connectImageDraftPort,IMAGE_DRAFT_COLLECTION,IMAGE_DRAFT_TTL_INDEX,type ImageDraftRecord } from '../src/storage/image-draft-storage.ts';
import { mongoCollectionPort } from '../src/storage/mongo-driver.ts';

// Explicit opt-in; no supplied connection string or production access.
// Run only against the dedicated local CI container.
if (process.env.SMM_MONGO_INTEGRATION !== '1') throw new Error('explicit isolated Mongo integration opt-in required');
const uri = 'mongodb://127.0.0.1:27017/?directConnection=true&retryWrites=false';
function client() { return new MongoClient(uri, { serverSelectionTimeoutMS: 5000 }); }

async function fixture() {
  const name = 'smm_ci_' + randomUUID().replaceAll('-', '');
  const a = client(), b = client();
  try {
    await Promise.all([a.connect(), b.connect()]);
    const ca = a.db(name).collection<Aggregate>('publications');
    const cb = b.db(name).collection<Aggregate>('publications');
    const first = new MongoPublicationStore(mongoCollectionPort(ca));
    const second = new MongoPublicationStore(mongoCollectionPort(cb));
    const draft = await first.create('workspace-a', 'synthetic integration content');
    const plan = await first.plan('workspace-a', draft._id, 'synthetic-account', 1000);
    return { a,b,name,first,second,draft,plan,close: async () => {
      try { await b.db(name).dropDatabase(); } finally { await Promise.all([a.close(),b.close()]); }
    } };
  } catch(e) { await Promise.allSettled([a.close(),b.close()]); throw e; }
}

test('two actual Mongo clients contend for one atomic claim', async () => {
  const f = await fixture();
  try {
    const {first,second,draft,plan} = f;
    await first.approve('workspace-a',draft._id,plan,'owner',1001);
    const results = await Promise.allSettled([
      first.claim('workspace-a',draft._id,plan,'owner',1002),
      second.claim('workspace-a',draft._id,plan,'owner',1002)
    ]);
    const claims = results.filter(r=>r.status==='fulfilled');
    assert.equal(claims.length,1);
    const saved = (await second.read('workspace-a',draft._id))!.plans[0];
    assert.equal(saved.state,'submitting');
    assert.ok(saved.claimId);
    await second.finish('workspace-a',draft._id,plan.id,saved.claimId!,{state:'accepted',providerId:'synthetic:receipt'},1003);
    assert.equal((await first.read('workspace-a',draft._id))!.plans[0].providerId,'synthetic:receipt');
    await assert.rejects(first.claim('workspace-a',draft._id,plan,'owner',1004));
  } finally { await f.close(); }
});

test('workspace, expiry, integrity and stale revision constraints are enforced by Mongo', async () => {
  const f = await fixture();
  try {
    const {first,second,draft,plan} = f;
    await assert.rejects(second.approve('workspace-b',draft._id,plan,'owner',1001));
    await assert.rejects(second.approve('workspace-a',draft._id,{...plan,text:'tampered'},'owner',1001));
    await assert.rejects(second.approve('workspace-a',draft._id,plan,'owner',plan.expiresAt));
    await first.approve('workspace-a',draft._id,plan,'owner',1001);
    await second.revise('workspace-a',draft._id,1,'revised');
    await assert.rejects(first.claim('workspace-a',draft._id,plan,'owner',1002));
    assert.equal(await first.read('workspace-b',draft._id),null);
    assert.equal((await first.read('workspace-a',draft._id))!.revision,2);
  } finally { await f.close(); }
});

test('claim survives disconnect and reconnect; uncertain submission is not retried', async () => {
  const f = await fixture();
  const c = client();
  try {
    const {first,second,draft,plan} = f;
    await first.approve('workspace-a',draft._id,plan,'owner',1001);
    const claim = await first.claim('workspace-a',draft._id,plan,'owner',1002);
    await f.a.close();
    await c.connect();
    const reconnected = new MongoPublicationStore(mongoCollectionPort(c.db(f.name).collection<Aggregate>('publications')));
    const saved = (await reconnected.read('workspace-a',draft._id))!.plans[0];
    assert.equal(saved.claimId,claim);
    assert.equal(saved.state,'submitting');
    await assert.rejects(reconnected.claim('workspace-a',draft._id,plan,'owner',1003));
    await assert.rejects(second.finish('workspace-a',draft._id,plan.id,'wrong',{state:'unknown'},1003));
    await reconnected.finish('workspace-a',draft._id,plan.id,claim,{state:'unknown'},1004);
    await assert.rejects(second.claim('workspace-a',draft._id,plan,'owner',1005));
    assert.equal((await second.read('workspace-a',draft._id))!.plans[0].state,'unknown');
  } finally { await c.close(); await f.close(); }
});

test('Mongo positional update targets exact plan, including after draft revision', async () => {
  const f = await fixture();
  try {
    const {first,second,draft,plan} = f;
    const another = await second.plan('workspace-a',draft._id,'other-synthetic-account',1000);
    await second.approve('workspace-a',draft._id,another,'owner',1001);
    const claim = await second.claim('workspace-a',draft._id,another,'owner',1002);
    await first.revise('workspace-a',draft._id,1,'new revision');
    await assert.rejects(second.finish('workspace-a',draft._id,another.id,claim,{state:'accepted',providerId:''},1003));
    await second.finish('workspace-a',draft._id,another.id,claim,{state:'accepted',providerId:'synthetic:another'},1004);
    const saved = (await first.read('workspace-a',draft._id))!;
    assert.equal(saved.plans.find(p=>p.id===plan.id)!.state,'planned');
    assert.equal(saved.plans.find(p=>p.id===another.id)!.state,'accepted');
  } finally { await f.close(); }
});

test('real Mongo atomic draft preview is durable and workspace-bound',async()=>{
  const f=await fixture();
  try{
    const p=await f.first.createPlanned('workspace-a','synthetic-account','exact synthetic draft',1000);
    const saved=await f.second.read('workspace-a',p.draftId);
    assert.equal(saved?.text,'exact synthetic draft');
    assert.equal(saved?.plans.length,1);
    assert.deepEqual(saved?.plans[0],p.plan);
    assert.equal(p.plan.state,'planned');
    assert.equal(await f.second.read('workspace-b',p.draftId),null);
  }finally{await f.close();}
});

test('dedicated draft storage enforces index and expiration in actual Mongo',async()=>{
  const f=await fixture();
  try{
    const c=f.a.db(f.name).collection<ExpiringDraft>('ephemeral_drafts');
    await c.createIndex({purgeAt:1},{name:draftIndex,expireAfterSeconds:0});
    await assertDraftExpiry(c);
    let now=Date.now();
    const store=expiringDraftStore(c,()=>now);
    const p=await store.createPlanned('smm-owner-workspace','synthetic-account','temporary synthetic text',now);
    assert.equal((await c.findOne({_id:p.draftId}))?.purgeAt.getTime(),p.plan.expiresAt);
    assert.equal((await store.read('smm-owner-workspace',p.draftId))?.text,'temporary synthetic text');
    now=p.plan.expiresAt;
    assert.equal(await store.read('smm-owner-workspace',p.draftId),null);
  }finally{await f.close();}
});

test('real Mongo approval ledger is exclusive across clients and retains receipt independently of draft',async()=>{
  const f=await fixture();
  try{
    const first=new ApprovalLedger(mongoApprovalPort(f.a.db(f.name).collection<ApprovalRecord>('approval_ledger')));
    const second=new ApprovalLedger(mongoApprovalPort(f.b.db(f.name).collection<ApprovalRecord>('approval_ledger')));
    const b:ApprovalBinding={_id:f.plan.id,draftId:f.draft._id,workspaceId:'workspace-a',accountId:'synthetic-account',hash:f.plan.hash,expiresAt:2000,approvedBy:'owner'};
    await first.approve(b,1000);
    await assert.rejects(second.approve(b,1001));
    await assert.rejects(second.claim({...b,hash:'b'.repeat(64)},1001));
    const results=await Promise.allSettled([first.claim(b,1001),second.claim(b,1001)]);
    const winners=results.filter(x=>x.status==='fulfilled');
    assert.equal(winners.length,1);
    const claim=(await first.read(b.workspaceId,b.draftId,b._id))!.claimId!;
    await assert.rejects(second.finish(b,'wrong',{state:'accepted',providerId:'urn:li:share:123'},1002));
    await second.finish(b,claim,{state:'accepted',providerId:'urn:li:share:123'},1002);
    await f.a.db(f.name).collection<Aggregate>('publications').deleteOne({_id:f.draft._id});
    const receipt=await first.read(b.workspaceId,b.draftId,b._id);
    assert.equal(receipt?.providerId,'urn:li:share:123');
    assert.equal(Object.hasOwn(receipt!,'text'),false);
    await assert.rejects(first.claim(b,1003));
    assert.equal(await first.read('workspace-b',b.draftId,b._id),null);
  }finally{await f.close();}
});

test('image review evidence persists across actual Mongo clients without execution eligibility',async()=>{
  const f=await fixture();
  try{
    const first=new ImageReviewLedger(mongoImageReviewPort(f.a.db(f.name).collection<ImageReviewRecord>(IMAGE_REVIEW_COLLECTION)));
    const second=new ImageReviewLedger(mongoImageReviewPort(f.b.db(f.name).collection<ImageReviewRecord>(IMAGE_REVIEW_COLLECTION)));
    const plan=parseImagePlan({schema:'linkedin-single-image-v1',workspaceId:'smm-owner-workspace',draftId:randomUUID(),planId:randomUUID(),
      accountId:'linkedin-personal:'+'a'.repeat(64),revision:1,text:'Synthetic private text',visibility:'PUBLIC',expiresAt:2000,
      image:{assetId:randomUUID(),sha256:'b'.repeat(64),byteLength:10,mime:'image/png',width:1,height:1,altText:'Synthetic private alt'}});
    const hash=imagePlanHash(plan);
    const results=await Promise.allSettled([first.record(plan,hash,1000),second.record(plan,hash,1000)]);
    assert.equal(results.filter(x=>x.status==='fulfilled').length,1);
    const receipt=await second.receipt(plan.workspaceId,plan.draftId,plan.planId);
    assert.equal(receipt.executionEligible,false);assert.equal(receipt.hash,hash);
    const raw=await f.a.db(f.name).collection<ImageReviewRecord>(IMAGE_REVIEW_COLLECTION).findOne({_id:plan.planId});
    assert.ok(raw);assert.equal(Object.hasOwn(raw,'text'),false);assert.equal(Object.hasOwn(raw,'executionEpoch'),false);
    assert.throws(()=>mongoImageReviewPort(f.a.db(f.name).collection<ImageReviewRecord>('approval_ledger')));
    await assert.rejects(second.receipt('foreign',plan.draftId,plan.planId));
  }finally{await f.close();}
});

test('image drafts require dedicated TTL and expire independently of review evidence',async()=>{
  const f=await fixture();
  try{
    const c=f.a.db(f.name).collection<ImageDraftRecord>(IMAGE_DRAFT_COLLECTION);
    await assert.rejects(connectImageDraftPort(c));
    await c.createIndex({purgeAt:1},{name:IMAGE_DRAFT_TTL_INDEX,expireAfterSeconds:0});
    let now=Date.now();
    const store=new ImageDraftStore(await connectImageDraftPort(c),()=>now);
    const second=new ImageDraftStore(await connectImageDraftPort(f.b.db(f.name).collection<ImageDraftRecord>(IMAGE_DRAFT_COLLECTION)),()=>now);
    const p=parseImagePlan({schema:'linkedin-single-image-v1',workspaceId:'smm-owner-workspace',draftId:randomUUID(),planId:randomUUID(),
      accountId:'linkedin-personal:'+'a'.repeat(64),revision:1,text:'Synthetic draft',visibility:'PUBLIC',expiresAt:now+60000,
      image:{assetId:randomUUID(),sha256:'b'.repeat(64),byteLength:10,mime:'image/png',width:1,height:1,altText:'Synthetic alt'}});
    await store.create(p);await assert.rejects(second.create(p));
    assert.deepEqual(await second.read(p.workspaceId,p.draftId,p.planId),p);
    const raw=await c.findOne({_id:p.draftId});assert.equal(raw?.purgeAt.getTime(),p.expiresAt);assert.equal(raw?.executionEligible,false);
    now=p.expiresAt;assert.equal(await second.read(p.workspaceId,p.draftId,p.planId),null);
    await assert.rejects(connectImageDraftPort(f.a.db(f.name).collection<ImageDraftRecord>('draft_previews')));
  }finally{await f.close();}
});
