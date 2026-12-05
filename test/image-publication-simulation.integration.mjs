// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// CI-only durable simulation tests. Never contact LinkedIn or a shared database.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp,mkdir,chmod,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MongoClient } from 'mongodb';
import { parseImagePlan,imagePlanHash } from '../src/core/linkedin-image-plan.ts';
import { ImageDraftStore,connectImageDraftPort,IMAGE_DRAFT_COLLECTION,IMAGE_DRAFT_TTL_INDEX } from '../src/storage/image-draft-storage.ts';
import { ImageReviewLedger,connectImageReviewPort,IMAGE_REVIEW_COLLECTION } from '../src/storage/image-review-ledger.ts';
import { ImageSimulationLedger,connectImageSimulationPort,IMAGE_SIMULATION_COLLECTION } from '../src/storage/image-simulation-ledger.ts';
import { createImagePublicationSimulator,SIMULATION_ACCOUNT } from '../src/service/image-publication-simulation.ts';
import { PrivateImageStore } from '../src/storage/private-image-store.ts';
import { QuotaImageStore,DEFAULT_MEDIA_QUOTA } from '../src/storage/quota-image-store.ts';

if(process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted'||process.env.SMM_IMAGE_SIMULATION_LAB!=='1')
  throw Error('disposable CI simulation required');
const workspace='smm-owner-workspace';
const bytes=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGPQLIwEAAG6APQlexPzAAAAAElFTkSuQmCC','base64');
const uri='mongodb://127.0.0.1:27017/?directConnection=true&retryWrites=false';

test('durable simulated image claims: separate permit, exact bytes, failure stages and no replay',{timeout:90000},async()=>{
  const name='smm_ci_image_sim_'+randomUUID().replaceAll('-','');
  const a=new MongoClient(uri,{serverSelectionTimeoutMS:5000});
  const b=new MongoClient(uri,{serverSelectionTimeoutMS:5000});
  const dir=await mkdtemp(join(tmpdir(),'smm-image-simulation-'));
  let now=Date.now();
  const clock=()=>now;
  try{
    await Promise.all([a.connect(),b.connect()]);
    const db=a.db(name);
    await db.createCollection(IMAGE_DRAFT_COLLECTION);
    await db.createCollection(IMAGE_REVIEW_COLLECTION);
    await db.createCollection(IMAGE_SIMULATION_COLLECTION);
    await db.collection(IMAGE_DRAFT_COLLECTION).createIndex({purgeAt:1},{name:IMAGE_DRAFT_TTL_INDEX,expireAfterSeconds:0});
    const c=db.collection(IMAGE_SIMULATION_COLLECTION);
    await c.createIndex({expiresAt:1},{name:'unexpected_ttl',expireAfterSeconds:0});
    await assert.rejects(connectImageSimulationPort(c));
    await c.dropIndex('unexpected_ttl');
    const port=await connectImageSimulationPort(c);
    const otherPort=await connectImageSimulationPort(b.db(name).collection(IMAGE_SIMULATION_COLLECTION));
    const ledger=new ImageSimulationLedger(port);
    const otherLedger=new ImageSimulationLedger(otherPort);
    const drafts=new ImageDraftStore(await connectImageDraftPort(db.collection(IMAGE_DRAFT_COLLECTION)),clock);
    const reviews=new ImageReviewLedger(await connectImageReviewPort(db.collection(IMAGE_REVIEW_COLLECTION)));
    const root=join(dir,'media-assets');
    await chmod(dir,0o700);await mkdir(root,{mode:0o700});
    const store=new QuotaImageStore(root,await PrivateImageStore.connect(root,clock),DEFAULT_MEDIA_QUOTA,clock);
    async function fixture(reviewed=true){
      const asset=await store.putNormalized(workspace,{bytes,mime:'image/png',width:1,height:1,altText:'Synthetic simulation ALT'},600000);
      const plan=parseImagePlan({schema:'linkedin-single-image-v1',workspaceId:workspace,
        draftId:randomUUID(),planId:randomUUID(),accountId:SIMULATION_ACCOUNT,revision:1,
        text:'Synthetic simulation text',visibility:'PUBLIC',expiresAt:now+120000,image:asset.image});
      await drafts.create(plan);
      const hash=imagePlanHash(plan);
      if(reviewed)await reviews.record(plan,hash,now);
      return {plan,request:{draftId:plan.draftId,planId:plan.planId,hash},
        permit:{schema:'image-simulation-permit-v1',planId:plan.planId,hash,expiresAt:plan.expiresAt}};
    }
    const deps={ledger,assets:store,reviews,readPlan:(w,d,p)=>drafts.read(w,d,p),
      resolveAccount:async()=>SIMULATION_ACCOUNT,resolvePermit:async()=>null,now:clock};
    const withPermit=(f,overrides={})=>createImagePublicationSimulator({...deps,resolvePermit:async()=>f.permit,...overrides});
    const f=await fixture();
    await assert.rejects(createImagePublicationSimulator(deps).run(f.request));
    await assert.rejects(withPermit(f,{resolveAccount:async()=>'other'}).run(f.request));
    await assert.rejects(withPermit(f,{resolvePermit:async()=>({...f.permit,hash:'f'.repeat(64)})}).run(f.request));
    await assert.rejects(withPermit(f).run({...f.request,hash:'f'.repeat(64)}));
    const unreviewed=await fixture(false);
    await assert.rejects(withPermit(unreviewed).run(unreviewed.request));
    const expired=await fixture();
    await assert.rejects(withPermit(expired,{resolvePermit:async()=>({...expired.permit,expiresAt:now})}).run(expired.request));
    assert.equal(await c.countDocuments(),0);

    const sim=withPermit(f);
    const done=await sim.run(f.request);
    assert.equal(done.state,'simulated');assert.equal(done.publicationEnabled,false);
    assert.equal(done.executionEligible,false);assert.equal(done.reconciliationRequired,false);
    assert.deepEqual(done.mockOperations,['register','upload','submit']);
    const stored=await c.findOne({_id:f.plan.planId});
    assert.equal(stored.stage,'simulated');assert.equal(stored.hash,f.request.hash);
    assert.equal(stored.imageSha256,f.plan.image.sha256);
    assert.ok(!JSON.stringify(stored).includes(f.plan.text));
    assert.ok(!JSON.stringify(stored).includes(f.plan.image.altText));
    assert.equal(stored.publicationEnabled,false);
    // New simulator/connection cannot replay a completed plan, even with a fresh permit.
    await assert.rejects(withPermit(f,{ledger:otherLedger}).run(f.request));
    assert.equal(await c.countDocuments({_id:f.plan.planId}),1);

    for(const [scenario,state,ops] of [
      ['register-rejected','failed',['register']],['register-unknown','unknown',['register']],
      ['upload-rejected','failed',['register','upload']],['upload-unknown','unknown',['register','upload']],
      ['submit-rejected','failed',['register','upload','submit']],['submit-unknown','unknown',['register','upload','submit']]
    ]){
      const item=await fixture();
      const r=await withPermit(item).run(item.request,scenario);
      assert.equal(r.state,state);assert.deepEqual(r.mockOperations,ops);
      assert.equal(r.reconciliationRequired,state==='unknown');
      assert.equal((await c.findOne({_id:item.plan.planId})).stage,state);
      await assert.rejects(withPermit(item,{ledger:otherLedger}).run(item.request));
    }

    const race=await fixture();
    const claims=await Promise.allSettled([ledger.claim(race.plan,now),otherLedger.claim(race.plan,now)]);
    assert.equal(claims.filter(r=>r.status==='fulfilled').length,1);
    const winner=claims.find(r=>r.status==='fulfilled').value;
    await assert.rejects(ledger.advance(winner,'submitting',now));
    const advancing=await Promise.allSettled([ledger.advance(winner,'registering',now),otherLedger.advance(winner,'registering',now)]);
    assert.equal(advancing.filter(r=>r.status==='fulfilled').length,1);
    await assert.rejects(withPermit(race).run(race.request));

    const interrupted=await fixture();
    const uncertainLedger=new ImageSimulationLedger({
      insertOne:r=>port.insertOne(r),
      advance:(r,next,n)=>next==='simulated'?Promise.reject(Error('synthetic acknowledgement loss')):port.advance(r,next,n)
    });
    const unknown=await withPermit(interrupted,{ledger:uncertainLedger}).run(interrupted.request);
    assert.equal(unknown.state,'unknown');assert.equal(unknown.reconciliationRequired,true);
    assert.deepEqual(unknown.mockOperations,['register','upload','submit']);
    assert.equal((await c.findOne({_id:interrupted.plan.planId})).stage,'submitting');
    await assert.rejects(withPermit(interrupted,{ledger:otherLedger}).run(interrupted.request));

    const changed=await fixture();
    let permits=0;
    const revoked=await withPermit(changed,{resolvePermit:async()=>++permits<=2?changed.permit:null}).run(changed.request);
    assert.equal(revoked.state,'unknown');assert.deepEqual(revoked.mockOperations,[]);
    await assert.rejects(withPermit(changed).run(changed.request));
    assert.equal((await c.findOne({_id:changed.plan.planId})).stage,'unknown');

    console.log('IMAGE_SIMULATION_DURABLE_EXCLUSIVE_CLAIMS_AND_NO_REPLAY_OK');
  }finally{
    try{if(/^smm_ci_image_sim_[a-f0-9]{32}$/.test(name))await a.db(name).dropDatabase();}
    finally{await Promise.allSettled([a.close(),b.close()]);await rm(dir,{recursive:true,force:true});}
  }
});
