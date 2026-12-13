// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Isolated loopback Mongo only, disposable database and synthetic evidence.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { MongoClient } from 'mongodb';
import { connectVideoReviewPort,VideoReviewLedger,VIDEO_REVIEW_COLLECTION,type VideoReviewRecord } from '../src/storage/video-review-ledger.ts';
import type { VideoReviewEvidence } from '../src/service/owner-video-review.ts';
if(process.env.SMM_MONGO_INTEGRATION!=='1')throw Error('isolated opt-in required');
test('real Mongo: independent clients, unique durable evidence, no TTL or execution grant',async()=>{
  const name='smm_ci_video_'+randomUUID().replaceAll('-','');
  const uri='mongodb://127.0.0.1:27017/?directConnection=true&retryWrites=false';
  const a=new MongoClient(uri,{serverSelectionTimeoutMS:5000}),b=new MongoClient(uri,{serverSelectionTimeoutMS:5000});
  try{
    await Promise.all([a.connect(),b.connect()]);
    const db=a.db(name),c=db.collection<VideoReviewRecord>(VIDEO_REVIEW_COLLECTION);
    await assert.rejects(connectVideoReviewPort(c));
    await db.createCollection(VIDEO_REVIEW_COLLECTION);
    await assert.rejects(connectVideoReviewPort(db.collection<VideoReviewRecord>('image_review_ledger')));
    const first=new VideoReviewLedger(await connectVideoReviewPort(c)),second=new VideoReviewLedger(await connectVideoReviewPort(b.db(name).collection<VideoReviewRecord>(VIDEO_REVIEW_COLLECTION)));
    const e:VideoReviewEvidence={workspaceId:'smm-owner-workspace',draftId:randomUUID(),planId:randomUUID(),accountId:'linkedin-personal:'+'a'.repeat(64),hash:'b'.repeat(64),planHash:'c'.repeat(64),sha256:'d'.repeat(64),byteLength:32,reviewedAt:1000,expiresAt:2000,reviewedBy:'smm-owner',executionEligible:false};
    const results=await Promise.allSettled([first.record(e),second.record(e)]);
    assert.equal(results.filter(x=>x.status==='fulfilled').length,1);
    assert.equal(await c.countDocuments(),1);
    const rec=await second.receipt(e.workspaceId,e.draftId,e.planId);
    assert.equal(rec.hash,e.hash);assert.equal(rec.executionEligible,false);
    await assert.rejects(first.record(e));
    await assert.rejects(first.receipt(e.workspaceId,randomUUID(),e.planId));
    await assert.rejects(first.record({...e,executionEligible:true} as unknown as VideoReviewEvidence));
    await c.createIndex({unexpectedExpiry:1},{expireAfterSeconds:0});
    await assert.rejects(connectVideoReviewPort(c));
  }finally{
    try{if(/^smm_ci_video_[a-f0-9]{32}$/.test(name))await a.db(name).dropDatabase();}
    finally{await Promise.all([a.close(),b.close()]);}
  }
});
