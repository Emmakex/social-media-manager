// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Dedicated CI Mongo instance only. No configured URI, production credentials,
// provider calls, public HTTP listener or external account.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp,mkdir,chmod,rm,readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { MongoClient } from 'mongodb';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createOfflineImageReview } from '../src/service/offline-image-review.ts';
import { OwnerSessions } from '../src/runtime/owner-session.ts';
import { PrivateImageStore } from '../src/storage/private-image-store.ts';
import { QuotaImageStore,DEFAULT_MEDIA_QUOTA } from '../src/storage/quota-image-store.ts';
import { connectImageDraftPort,IMAGE_DRAFT_COLLECTION,IMAGE_DRAFT_TTL_INDEX,type ImageDraftRecord } from '../src/storage/image-draft-storage.ts';
import { connectImageReviewPort,IMAGE_REVIEW_COLLECTION,type ImageReviewRecord } from '../src/storage/image-review-ledger.ts';
import { sweepMediaAssets } from '../src/runtime/media-maintenance.ts';
import type { Context } from '../src/service/publication-service.ts';
import { parseImagePlan,imagePlanHash } from '../src/core/linkedin-image-plan.ts';
import { connectImageGrantPort,IMAGE_GRANT_COLLECTION,type GrantRecord } from '../src/storage/image-execution-grants.ts';
import { connectImageExecutionPort,IMAGE_EXECUTION_COLLECTION,ImageExecutionLedger,type ImageExecutionRecord } from '../src/storage/image-execution-ledger.ts';

if(process.env.SMM_MONGO_INTEGRATION!=='1')throw Error('explicit isolated Mongo integration opt-in required');
const uri='mongodb://127.0.0.1:27017/?directConnection=true&retryWrites=false';
const workspace='smm-owner-workspace';
const ctx:Context={actorId:'smm-owner',workspaceId:workspace,channel:'mcp'};
const ui:Context={...ctx,channel:'owner-ui'};
const password='b'.repeat(64); // synthetic only
const fixtureText='Synthetic Mongo image review <test>';
const alt='Synthetic Mongo ALT';
const bytes=Buffer.from([137,80,78,71,13,10,26,10,1,2,3]); // synthetic decoder output, not a decoder test

async function fixture(fn:(a:MongoClient,b:MongoClient,name:string)=>Promise<void>){
  const name='smm_ci_image_'+randomUUID().replaceAll('-','');
  const a=new MongoClient(uri,{serverSelectionTimeoutMS:5000});
  const b=new MongoClient(uri,{serverSelectionTimeoutMS:5000});
  try{
    await Promise.all([a.connect(),b.connect()]);
    await fn(a,b,name);
  }finally{
    try{if(/^smm_ci_image_[a-f0-9]{32}$/.test(name))await a.db(name).dropDatabase();}
    finally{await Promise.all([a.close(),b.close()]);}
  }
}
function payload(r:unknown){
  const result=r as {isError?:boolean;content:{type:string;text:string}[]};
  assert.notEqual(result.isError,true);
  return JSON.parse(result.content[0].text);
}

test('Mongo runtime ports fail closed on missing, incorrect or competing TTL and wrong collections',async()=>fixture(async(a,b,name)=>{
  const db=a.db(name);
  const c=db.collection<ImageDraftRecord>(IMAGE_DRAFT_COLLECTION);
  const l=db.collection<ImageReviewRecord>(IMAGE_REVIEW_COLLECTION);
  await assert.rejects(connectImageDraftPort(c));
  await assert.rejects(connectImageReviewPort(l));
  await db.createCollection(IMAGE_DRAFT_COLLECTION);
  await db.createCollection(IMAGE_REVIEW_COLLECTION);
  await assert.rejects(connectImageDraftPort(c));
  await c.createIndex({purgeAt:1},{name:IMAGE_DRAFT_TTL_INDEX,expireAfterSeconds:60});
  await assert.rejects(connectImageDraftPort(c));
  await c.dropIndex(IMAGE_DRAFT_TTL_INDEX);
  await c.createIndex({purgeAt:1},{name:IMAGE_DRAFT_TTL_INDEX,expireAfterSeconds:0,partialFilterExpression:{executionEligible:false}});
  await assert.rejects(connectImageDraftPort(c));
  await c.dropIndex(IMAGE_DRAFT_TTL_INDEX);
  await c.createIndex({purgeAt:1},{name:IMAGE_DRAFT_TTL_INDEX,expireAfterSeconds:0});
  await connectImageDraftPort(c);
  await c.createIndex({otherExpiry:1},{name:'competing_ttl',expireAfterSeconds:0});
  await assert.rejects(connectImageDraftPort(b.db(name).collection<ImageDraftRecord>(IMAGE_DRAFT_COLLECTION)));
  await connectImageReviewPort(l);
  await l.createIndex({otherExpiry:1},{name:'unexpected_review_ttl',expireAfterSeconds:0});
  await assert.rejects(connectImageReviewPort(l));
  await assert.rejects(connectImageReviewPort(db.collection<ImageReviewRecord>('approval_ledger')));
  await assert.rejects(connectImageDraftPort(db.collection<ImageDraftRecord>('draft_previews')));
}));

test('real Mongo full image review: exact binding, exclusive durable evidence, logical expiry and automatic TTL deletion',{timeout:150000},async()=>fixture(async(a,b,name)=>{
  const db=a.db(name);
  // DDL only inside the randomly named disposable test database.
  await db.createCollection(IMAGE_DRAFT_COLLECTION);
  await db.createCollection(IMAGE_REVIEW_COLLECTION);
  const draftCollection=db.collection<ImageDraftRecord>(IMAGE_DRAFT_COLLECTION);
  const reviewCollection=db.collection<ImageReviewRecord>(IMAGE_REVIEW_COLLECTION);
  await draftCollection.createIndex({purgeAt:1},{name:IMAGE_DRAFT_TTL_INDEX,expireAfterSeconds:0});
  const dir=await mkdtemp(join(tmpdir(),'smm-mongo-image-'));
  const root=join(dir,'media-assets');
  const clients:Client[]=[];
  const closeServers:(()=>Promise<void>)[]=[];
  try{
    await chmod(dir,0o700);await mkdir(root,{mode:0o700});
    let now=Date.now();
    const base=await PrivateImageStore.connect(root,()=>now);
    const store=new QuotaImageStore(root,base,DEFAULT_MEDIA_QUOTA,()=>now);
    const input={bytes,mime:'image/png' as const,width:1,height:1,altText:alt};
    const short=await store.putNormalized(workspace,input,30000);
    const live=await store.putNormalized(workspace,input,600000);
    async function setup(m:MongoClient){
      const sessions=new OwnerSessions(async p=>p===password,()=>now);
      const token=await sessions.login(password);assert.ok(token);
      const review=await createOfflineImageReview({root,now:()=>now,sessions,
        resolveAccount:async()=>'linkedin-personal:'+'a'.repeat(64),
        draftPort:await connectImageDraftPort(m.db(name).collection<ImageDraftRecord>(IMAGE_DRAFT_COLLECTION)),
        reviewPort:await connectImageReviewPort(m.db(name).collection<ImageReviewRecord>(IMAGE_REVIEW_COLLECTION))});
      const server=review.createServer(async()=>({context:ctx,scopes:['social:read','social:draft']}));
      closeServers.push(()=>server.close());
      const client=new Client({name:'mongo-image-ci',version:'1.0.0'});clients.push(client);
      const [x,y]=InMemoryTransport.createLinkedPair();await server.connect(x);await client.connect(y);
      return {review,token,call:(name:string,args:Record<string,unknown>)=>client.callTool({name,arguments:args})};
    }
    const first=await setup(a),second=await setup(b);
    const create=(id:string)=>first.call('social_create_image_draft',{text:fixtureText,assetId:id});
    const draft=payload(await create(short.image.assetId)),kept=payload(await create(live.image.assetId));
    const ids={draftId:draft.draftId,planId:draft.planId};
    const keptIds={draftId:kept.draftId,planId:kept.planId};
    assert.equal(draft.image.sha256,short.image.sha256);
    assert.equal(draft.expiresAt,short.expiresAt);
    assert.equal(draft.executionEligible,false);
    assert.equal(draft.publicationEnabled,false);
    assert.deepEqual(payload(await second.call('social_preview_image_post',ids)),draft);
    const stored=await draftCollection.findOne({_id:draft.draftId});assert.ok(stored);
    assert.equal(stored.purgeAt.getTime(),draft.expiresAt);
    assert.equal(stored.executionEligible,false);
    assert.equal(Object.hasOwn(stored,'bytes'),false);
    assert.equal(await reviewCollection.countDocuments(),0);
    async function reviewAndConfirm(f:typeof first){
      const view=await f.review.review(ui,f.token,draft.draftId,draft.planId);
      assert.ok(view.body.includes('data:image/png;base64,'+bytes.toString('base64')));
      assert.ok(view.body.includes('Synthetic Mongo image review &lt;test&gt;'));
      const csrf=/name="csrf" value="([a-f0-9]{64})"/.exec(view.body)?.[1];assert.ok(csrf);
      return ()=>f.review.approve(ui,f.token,draft.draftId,draft.planId,draft.hash,csrf,'yes');
    }
    const approveA=await reviewAndConfirm(first),approveB=await reviewAndConfirm(second);
    // Independent owner sessions, actual unique Mongo _id across two connections.
    // Retry only transient fixture read lock contention before issuing challenges is unnecessary:
    // setup and challenge creation were sequential, but approval itself may fail closed on the lock.
    const results=await Promise.allSettled([approveA(),approveB()]);
    assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
    // The independent unused challenge, if any, must not create another record.
    await assert.rejects(approveA());await assert.rejects(approveB());
    assert.equal(await reviewCollection.countDocuments(),1);
    const receipt=payload(await second.call('social_get_image_receipt',ids));
    assert.equal(receipt.hash,draft.hash);assert.equal(receipt.imageSha256,short.image.sha256);
    assert.equal(receipt.executionEligible,false);
    const raw=await reviewCollection.findOne({_id:draft.planId});assert.ok(raw);
    assert.ok(!JSON.stringify(raw).includes(fixtureText));assert.ok(!JSON.stringify(raw).includes(alt));
    assert.equal(Object.hasOwn(raw,'executionEpoch'),false);

    // Advance only the application clock to the exact expiry boundary; Mongo wall clock is untouched.
    assert.ok(Date.now()<short.expiresAt,'fixture setup exceeded short asset lifetime');
    now=short.expiresAt;
    assert.equal(await draftCollection.countDocuments({_id:draft.draftId}),1);
    assert.equal((await second.call('social_preview_image_post',ids)).isError,true);
    assert.equal((await sweepMediaAssets(root,()=>now)).expired,1);
    assert.deepEqual(await readdir(root),[live.image.assetId+'.asset']);
    assert.equal(payload(await second.call('social_preview_image_post',keptIds)).hash,kept.hash);
    // Observe real asynchronous TTL cleanup; no delete command or Mongo server parameter change.
    const deadline=performance.now()+115000;
    while(await draftCollection.countDocuments({_id:draft.draftId})){
      if(performance.now()>=deadline)throw Error('Mongo TTL monitor did not delete synthetic expired draft within bounded observation');
      await delay(1000);
    }
    assert.equal(await draftCollection.countDocuments({_id:kept.draftId}),1);
    assert.deepEqual(payload(await second.call('social_get_image_receipt',ids)),receipt);
    assert.equal((await second.call('social_preview_image_post',ids)).isError,true);
    assert.equal(await reviewCollection.countDocuments(),1);
    console.log('IMAGE_MONGO_TTL_PHYSICAL_DELETE_AND_REVIEW_RETENTION_OK');
  }finally{
    await Promise.allSettled(clients.map(c=>c.close()));
    await Promise.allSettled(closeServers.map(close=>close()));
    await rm(dir,{recursive:true,force:true});
  }
}));

test('real Mongo: independent execution grant, unique claim, durable readiness counter and private receipt',async()=>fixture(async(a,b,name)=>{
  const db=a.db(name),now=Date.now(),epoch='e'.repeat(64),accountId='linkedin-personal:'+'a'.repeat(64);
  await db.createCollection(IMAGE_GRANT_COLLECTION);await db.createCollection(IMAGE_EXECUTION_COLLECTION);
  const grantA=await connectImageGrantPort(db.collection<GrantRecord>(IMAGE_GRANT_COLLECTION));
  const grantB=await connectImageGrantPort(b.db(name).collection<GrantRecord>(IMAGE_GRANT_COLLECTION));
  const collection=db.collection<ImageExecutionRecord>(IMAGE_EXECUTION_COLLECTION);
  const ledgerA=new ImageExecutionLedger(await connectImageExecutionPort(collection));
  const ledgerB=new ImageExecutionLedger(await connectImageExecutionPort(b.db(name).collection<ImageExecutionRecord>(IMAGE_EXECUTION_COLLECTION)));
  const plan=parseImagePlan({schema:'linkedin-single-image-v1',workspaceId:workspace,accountId,revision:1,draftId:randomUUID(),planId:randomUUID(),
    text:'Synthetic Mongo execution',visibility:'PUBLIC',expiresAt:now+120000,image:{assetId:randomUUID(),sha256:'b'.repeat(64),byteLength:32,mime:'image/png',width:1,height:1,altText:'Synthetic ALT'}});
  const hash=imagePlanHash(plan),review:ImageReviewRecord={_id:plan.planId,draftId:plan.draftId,workspaceId:workspace,accountId,approvedBy:'smm-owner',
    hash,imageSha256:plan.image.sha256,approvedAt:now-1000,expiresAt:plan.expiresAt,schema:'linkedin-image-review-v1',state:'reviewed',executionEligible:false};
  const grant:GrantRecord={_id:plan.planId,schema:'image-execution-grant-v1',grantId:randomUUID(),epoch,approvedBy:'smm-owner',
    workspaceId:workspace,draftId:plan.draftId,planId:plan.planId,accountId,hash,imageSha256:plan.image.sha256,version:'202610',issuedAt:now-500,expiresAt:now+60000};
  const issued=await Promise.allSettled([grantA.insertOne(grant),grantB.insertOne(grant)]);
  assert.equal(issued.filter(x=>x.status==='fulfilled').length,1);
  const read=await grantB.findOne(workspace,plan.draftId,plan.planId);assert.ok(read);assert.deepEqual(read,grant);
  const claims=await Promise.allSettled([ledgerA.claim(plan,review,read,epoch,now),ledgerB.claim(plan,review,read,epoch,now)]);
  assert.equal(claims.filter(x=>x.status==='fulfilled').length,1);
  const winner=claims.find(x=>x.status==='fulfilled');assert.ok(winner&&winner.status==='fulfilled');let c=winner.value;
  const previous=c;c=await ledgerA.advance(c,{stage:'registering'},now+1);
  await assert.rejects(ledgerB.advance(previous,{stage:'registering'},now+1));
  c=await ledgerA.advance(c,{stage:'registered',imageUrn:'urn:li:image:FIXTURE'},now+2);
  c=await ledgerA.advance(c,{stage:'uploading'},now+3);c=await ledgerA.advance(c,{stage:'uploaded'},now+4);
  c=await ledgerA.advance(c,{stage:'checking'},now+5);
  await assert.rejects(ledgerA.advance(c,{stage:'checking'},now+6));
  c=await ledgerB.advance(c,{stage:'checking'},now+2005);assert.equal(c.readinessChecks,2);
  c=await ledgerA.advance(c,{stage:'available'},now+2006);c=await ledgerB.advance(c,{stage:'submitting'},now+2007);
  c=await ledgerA.advance(c,{stage:'accepted',providerId:'urn:li:share:123'},now+60001);
  const receipt=await ledgerB.receipt(workspace,plan.draftId,plan.planId);
  assert.equal(receipt.state,'accepted');assert.equal(receipt.verified,false);assert.equal(receipt.retryAllowed,false);
  assert.ok(!JSON.stringify(receipt).includes('urn:li:'));
  assert.equal(await collection.countDocuments(),1);
  assert.equal((await collection.findOne({_id:plan.planId}))?.readinessChecks,2);
  await assert.rejects(ledgerB.claim(plan,review,grant,epoch,now));
  await collection.createIndex({expiresAt:1},{expireAfterSeconds:0,name:'unexpected_execution_ttl'});
  await assert.rejects(connectImageExecutionPort(collection));
  console.log('IMAGE_EXECUTION_MONGO_UNIQUE_CLAIM_AND_RECEIPT_OK');
}));
