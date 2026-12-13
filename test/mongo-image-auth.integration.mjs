// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Authenticated, disposable GitHub-hosted CI Mongo container ONLY.
// No production URI, configuration, credentials or provider access.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes,randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { MongoClient,MongoServerError } from 'mongodb';
import { parseImagePlan,imagePlanHash } from '../src/core/linkedin-image-plan.ts';
import { ImageDraftStore,connectImageDraftPort,IMAGE_DRAFT_COLLECTION,IMAGE_DRAFT_TTL_INDEX } from '../src/storage/image-draft-storage.ts';
import { ImageReviewLedger,connectImageReviewPort,IMAGE_REVIEW_COLLECTION } from '../src/storage/image-review-ledger.ts';

if(process.env.GITHUB_ACTIONS!=='true'||process.env.CI!=='true'||process.env.SMM_MONGO_AUTH_INTEGRATION!=='1')
  throw Error('explicit disposable GitHub CI authentication lab opt-in required');
const adminPassword=process.env.SMM_CI_MONGO_ADMIN_PASSWORD;
if(!/^[a-f0-9]{64}$/.test(adminPassword??''))throw Error('fresh synthetic administrator password required');
const endpoint='mongodb://127.0.0.1:27019';
import { provisionNewMultimediaDatabase } from '../scripts/provision-multimedia-mongo.ts';
import { IMAGE_DB_ROLES,IMAGE_UNIFIED_DB,assertImageDbAuthority } from '../src/storage/image-unified-mongo.ts';
const adminUser='smm_ci_image_admin';
const workspace='smm-owner-workspace';
const draftName=IMAGE_DRAFT_COLLECTION,reviewName=IMAGE_REVIEW_COLLECTION;
const actions=['find','insert','listIndexes'];

function client(username,password,authSource){
  return new MongoClient(endpoint,{directConnection:true,retryWrites:false,
    serverSelectionTimeoutMS:3000,connectTimeoutMS:3000,maxPoolSize:2,
    ...(username?{auth:{username,password},authSource,authMechanism:'SCRAM-SHA-256'}:{})});
}
async function readyAdmin(){
  const deadline=performance.now()+45000;
  while(performance.now()<deadline){
    const c=client(adminUser,adminPassword,'admin');
    try{
      await c.connect();
      const state=await c.db('admin').command({connectionStatus:1});
      if(!state.authInfo.authenticatedUsers.some(u=>u.user===adminUser&&u.db==='admin')||
        !state.authInfo.authenticatedUserRoles.some(r=>r.role==='root'&&r.db==='admin'))
        throw Error('unexpected administrator identity');
      return c;
    }catch{await c.close();await delay(500);}
  }
  throw Error('authenticated disposable Mongo container unavailable');
}
const denied=fn=>assert.rejects(fn,e=>e instanceof MongoServerError&&e.code===13);

test('authenticated image review Mongo role permits only exact collection reads, inserts and index inspection',{timeout:90000},async()=>{
  const suffix=randomUUID().replaceAll('-','');
  const dbName='smm_ci_image_auth_'+suffix;
  const otherDb='smm_ci_image_neighbor_'+suffix;
  const username='smm_ci_review_writer',role='image_review_runtime';
  const password=randomBytes(32).toString('hex');
  let admin,first,second,anonymous,wrong;
  try{
    admin=await readyAdmin();
    const db=admin.db(dbName);
    // All DDL is restricted to freshly generated synthetic databases.
    assert.match(dbName,/^smm_ci_image_auth_[a-f0-9]{32}$/);
    assert.match(otherDb,/^smm_ci_image_neighbor_[a-f0-9]{32}$/);
    await db.createCollection(draftName);
    await db.createCollection(reviewName);
    await db.collection(draftName).createIndex({purgeAt:1},{name:IMAGE_DRAFT_TTL_INDEX,expireAfterSeconds:0});
    await db.collection('text_draft_sentinel').insertOne({_id:'synthetic-text',marker:'untouched'});
    await admin.db(otherDb).collection(draftName).insertOne({_id:'synthetic-neighbor',marker:'untouched'});
    const privileges=[draftName,reviewName].map(collection=>({resource:{db:dbName,collection},actions:[...actions]}));
    await db.command({createRole:role,privileges,roles:[]});
    await db.command({createUser:username,pwd:password,roles:[{role,db:dbName}],mechanisms:['SCRAM-SHA-256']});

    // Prove the server enforces authentication, rather than merely accepting a role definition.
    anonymous=client();
    await anonymous.connect();
    await denied(()=>anonymous.db(dbName).command({find:draftName,filter:{}}));
    wrong=client(username,randomBytes(32).toString('hex'),dbName);
    await assert.rejects(wrong.connect(),e=>e instanceof MongoServerError&&e.code===18);
    first=client(username,password,dbName);
    second=client(username,password,dbName);
    await Promise.all([first.connect(),second.connect()]);
    for(const c of [first,second]){
      const status=await c.db(dbName).command({connectionStatus:1,showPrivileges:true});
      assert.deepEqual(status.authInfo.authenticatedUsers,[{user:username,db:dbName}]);
      assert.deepEqual(status.authInfo.authenticatedUserRoles,[{role,db:dbName}]);
      const effective=status.authInfo.authenticatedUserPrivileges.map(p=>({
        resource:p.resource,actions:[...p.actions].sort()
      })).sort((a,b)=>a.resource.collection.localeCompare(b.resource.collection));
      assert.deepEqual(effective,privileges.map(p=>({resource:p.resource,actions:[...p.actions].sort()}))
        .sort((a,b)=>a.resource.collection.localeCompare(b.resource.collection)));
    }

    // Exercise the real reviewed adapters and immutable record services with the limited role.
    const now=Date.now();
    const plan=parseImagePlan({schema:'linkedin-single-image-v1',workspaceId:workspace,
      draftId:randomUUID(),planId:randomUUID(),accountId:'linkedin-personal:'+'a'.repeat(64),
      revision:1,text:'Synthetic authenticated Mongo draft',visibility:'PUBLIC',expiresAt:now+120000,
      image:{assetId:randomUUID(),sha256:'b'.repeat(64),byteLength:10,mime:'image/png',width:1,height:1,altText:'Synthetic ALT'}});
    const make=async c=>({
      drafts:new ImageDraftStore(await connectImageDraftPort(c.db(dbName).collection(draftName)),()=>now),
      ledger:new ImageReviewLedger(await connectImageReviewPort(c.db(dbName).collection(reviewName)))
    });
    const a=await make(first),b=await make(second);
    await a.drafts.create(plan);
    assert.deepEqual(await b.drafts.read(workspace,plan.draftId,plan.planId),plan);
    assert.equal(await b.drafts.read('foreign',plan.draftId,plan.planId),null);
    await assert.rejects(b.drafts.create(plan),e=>e instanceof MongoServerError&&e.code===11000);
    const hash=imagePlanHash(plan);
    const results=await Promise.allSettled([a.ledger.record(plan,hash,now),b.ledger.record(plan,hash,now)]);
    assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
    const loser=results.find(r=>r.status==='rejected');
    assert.ok(loser.reason instanceof MongoServerError&&loser.reason.code===11000);
    const receipt=await b.ledger.receipt(workspace,plan.draftId,plan.planId);
    assert.equal(receipt.hash,hash);assert.equal(receipt.executionEligible,false);
    console.log('AUTHENTICATED_IMAGE_PORTS_AND_EXCLUSIVE_INSERT_OK');

    // Attempt only against synthetic targets in this dedicated disposable instance.
    // Require MongoDB authorization error 13, not an unrelated validation failure.
    const limited=first.db(dbName);
    for(const [collection,id] of [[draftName,plan.draftId],[reviewName,plan.planId]]){
      await denied(()=>limited.command({update:collection,updates:[{q:{_id:id},u:{$set:{executionEligible:true}}}]}));
      await denied(()=>limited.command({delete:collection,deletes:[{q:{_id:id},limit:1}]}));
      await denied(()=>limited.command({createIndexes:collection,indexes:[{key:{synthetic:1},name:'forbidden_index'}]}));
      await denied(()=>limited.command({dropIndexes:collection,index:'*'}));
      await denied(()=>limited.command({drop:collection}));
    }
    await denied(()=>limited.command({collMod:draftName,index:{name:IMAGE_DRAFT_TTL_INDEX,expireAfterSeconds:60}}));
    await denied(()=>limited.command({find:'text_draft_sentinel',filter:{}}));
    await denied(()=>limited.command({insert:'text_draft_sentinel',documents:[{_id:'forbidden'}]}));
    await denied(()=>first.db(otherDb).command({find:draftName,filter:{}}));
    await denied(()=>first.db(otherDb).command({insert:draftName,documents:[{_id:'forbidden'}]}));
    await denied(()=>limited.command({create:'forbidden_collection'}));
    await denied(()=>limited.command({createUser:'forbidden_user',pwd:randomBytes(32).toString('hex'),roles:[]}));
    await denied(()=>limited.command({grantRolesToUser:username,roles:[{role:'readWrite',db:dbName}]}));
    await denied(()=>limited.command({dropDatabase:1}));

    // Verify the exact records, evidence and unrelated fixtures remain unchanged.
    assert.deepEqual(await b.drafts.read(workspace,plan.draftId,plan.planId),plan);
    assert.deepEqual(await b.ledger.receipt(workspace,plan.draftId,plan.planId),receipt);
    assert.equal(await db.collection(reviewName).countDocuments(),1);
    assert.equal((await db.collection(draftName).listIndexes().toArray()).find(i=>i.name===IMAGE_DRAFT_TTL_INDEX).expireAfterSeconds,0);
    assert.deepEqual(await db.collection('text_draft_sentinel').find().toArray(),[{_id:'synthetic-text',marker:'untouched'}]);
    assert.deepEqual(await admin.db(otherDb).collection(draftName).find().toArray(),[{_id:'synthetic-neighbor',marker:'untouched'}]);
    console.log('MONGO_AUTH_LEAST_PRIVILEGE_DENIALS_AND_INTEGRITY_OK');
  }finally{
    await Promise.allSettled([first,second,anonymous,wrong].filter(Boolean).map(c=>c.close()));
    // Container lifecycle is managed by CI; no production/shared database cleanup.
    if(admin)await admin.close();
  }
});

test('disposable Mongo: provision exact new multimedia database roles and deny cross-collection authority',{timeout:90000},async()=>{
  const admin=await readyAdmin(),clients=[];
  try{
    const secrets=Object.fromEntries(Object.keys(IMAGE_DB_ROLES).map(k=>[k,randomBytes(32).toString('hex')]));
    await provisionNewMultimediaDatabase(admin,secrets);
    await assert.rejects(provisionNewMultimediaDatabase(admin,secrets));
    for(const [k,r] of Object.entries(IMAGE_DB_ROLES)){
      const c=client(r.user,secrets[k],IMAGE_UNIFIED_DB);clients.push(c);await c.connect();
      const db=c.db(IMAGE_UNIFIED_DB);
      assertImageDbAuthority(await db.command({connectionStatus:1,showPrivileges:true}),k);
      const id='fixture-'+k;
      await db.collection(r.collection).insertOne({_id:id});
      assert.equal((await db.collection(r.collection).findOne({_id:id}))._id,id);
      for(const other of Object.values(IMAGE_DB_ROLES).filter(x=>x.collection!==r.collection)){
        await denied(()=>db.command({find:other.collection,filter:{}}));
        await denied(()=>db.command({insert:other.collection,documents:[{_id:'forbidden'}]}));
      }
      if(k==='execution')assert.equal((await db.collection(r.collection).updateOne({_id:id},{$set:{marker:true}})).modifiedCount,1);
      else await denied(()=>db.command({update:r.collection,updates:[{q:{_id:id},u:{$set:{marker:true}}}]}));
      await denied(()=>db.command({delete:r.collection,deletes:[{q:{_id:id},limit:1}]}));
      await denied(()=>db.command({drop:r.collection}));
      await denied(()=>db.command({createIndexes:r.collection,indexes:[{key:{marker:1},name:'forbidden'}]}));
      await denied(()=>db.command({find:'text_draft_sentinel',filter:{}}));
    }
    console.log('MULTIMEDIA_AUTHENTICATED_EXACT_ROLE_PROVISIONING_OK');
  }finally{await Promise.allSettled(clients.map(c=>c.close()));await admin.close();}
});

test('disposable Mongo: isolated video draft and review roles deny update, cross-access and image DB access',{timeout:90000},async()=>{
  const {provisionNewVideoReviewDatabase}=await import('../scripts/provision-video-review-mongo.ts');
  const {VIDEO_DB_ROLES,VIDEO_UNIFIED_DB,assertVideoDbAuthority}=await import('../src/storage/video-unified-mongo.ts');
  const {VideoDraftStore,connectVideoDraftPort,VIDEO_DRAFT_COLLECTION}=await import('../src/storage/video-draft-storage.ts');
  const {VideoReviewLedger,connectVideoReviewPort,VIDEO_REVIEW_COLLECTION}=await import('../src/storage/video-review-ledger.ts');
  const admin=await readyAdmin(),clients=[];
  try{
    const secrets={drafts:randomBytes(32).toString('hex'),reviews:randomBytes(32).toString('hex')};
    await provisionNewVideoReviewDatabase(admin,secrets);
    await assert.rejects(provisionNewVideoReviewDatabase(admin,secrets));
    for(const [k,r] of Object.entries(VIDEO_DB_ROLES)){
      const c=client(r.user,secrets[k],VIDEO_UNIFIED_DB);clients.push(c);await c.connect();
      const db=c.db(VIDEO_UNIFIED_DB);
      assertVideoDbAuthority(await db.command({connectionStatus:1,showPrivileges:true}),k);
      const other=Object.values(VIDEO_DB_ROLES).find(x=>x.collection!==r.collection);
      await denied(()=>db.command({find:other.collection,filter:{}}));
      await denied(()=>db.command({insert:other.collection,documents:[{_id:'forbidden'}]}));
      await denied(()=>db.command({update:r.collection,updates:[{q:{},u:{$set:{executionEligible:true}}}]}));
      await denied(()=>db.command({delete:r.collection,deletes:[{q:{},limit:1}]}));
      await denied(()=>db.command({createIndexes:r.collection,indexes:[{key:{forbidden:1},name:'forbidden'}]}));
      await denied(()=>c.db(IMAGE_UNIFIED_DB).command({find:IMAGE_DRAFT_COLLECTION,filter:{}}));
    }
    const now=Date.now(),p={schema:'linkedin-single-video-v1',workspaceId:workspace,draftId:randomUUID(),planId:randomUUID(),accountId:'linkedin-personal:'+'a'.repeat(64),revision:1,title:'Synthetic',text:'Full caption',visibility:'PUBLIC',expiresAt:now+120000,video:{sha256:'b'.repeat(64),byteLength:32}};
    const drafts=new VideoDraftStore(await connectVideoDraftPort(clients[0].db(VIDEO_UNIFIED_DB).collection(VIDEO_DRAFT_COLLECTION)),()=>now);
    const reviews=new VideoReviewLedger(await connectVideoReviewPort(clients[1].db(VIDEO_UNIFIED_DB).collection(VIDEO_REVIEW_COLLECTION)));
    await drafts.create(p);
    assert.deepEqual(await drafts.read(workspace,p.draftId,p.planId),p);
    const e={workspaceId:workspace,draftId:p.draftId,planId:p.planId,accountId:p.accountId,hash:'c'.repeat(64),planHash:'d'.repeat(64),sha256:p.video.sha256,byteLength:p.video.byteLength,expiresAt:p.expiresAt,reviewedAt:now,reviewedBy:'smm-owner',executionEligible:false};
    await reviews.record(e);await assert.rejects(reviews.record(e));
    assert.equal((await reviews.receipt(workspace,p.draftId,p.planId)).executionEligible,false);
    console.log('VIDEO_REVIEW_DATABASE_LEAST_PRIVILEGE_OK');
  }finally{await Promise.allSettled(clients.map(c=>c.close()));await admin.close();}
});
