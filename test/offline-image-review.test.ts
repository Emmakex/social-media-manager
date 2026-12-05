// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Offline integration: synthetic asset, private disk store, in-memory database ports,
// real SDK transport and separate owner session. No provider, network or live account.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,chmod,rm,mkdir,rmdir,readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createMediaPipeline } from '../src/service/media-pipeline.ts';
import { createOfflineImageReview } from '../src/service/offline-image-review.ts';
import { sweepMediaAssets } from '../src/runtime/media-maintenance.ts';
import { OwnerSessions } from '../src/runtime/owner-session.ts';
import type { ImageDraftRecord } from '../src/storage/image-draft-storage.ts';
import type { ImageReviewRecord } from '../src/storage/image-review-ledger.ts';
import type { Context } from '../src/service/publication-service.ts';

const workspace='smm-owner-workspace';
const ctx:Context={actorId:'smm-owner',workspaceId:workspace,channel:'mcp'};
const ui:Context={...ctx,channel:'owner-ui'};
const bytes=Buffer.from([137,80,78,71,13,10,26,10,1,2,3]); // synthetic decoder fixture
const fixtureText='Synthetic image draft <test>';
const password='b'.repeat(64);

async function fixture(fn:(f:Awaited<ReturnType<typeof setup>>)=>Promise<void>){
  const dir=await mkdtemp(join(tmpdir(),'smm-offline-review-'));
  const root=join(dir,'media-assets');
  try{await chmod(dir,0o700);await mkdir(root,{mode:0o700});
    const f=await setup(root);
    try{await fn(f);}finally{await f.client.close();await f.server.close();}
  }finally{await rm(dir,{recursive:true,force:true});}
}

async function setup(root:string){
  let now=1700000000000,scopes=['social:read','social:draft'],revoked=false;
  let account='linkedin-personal:'+'a'.repeat(64);
  const draftRecords=new Map<string,ImageDraftRecord>(),reviewRecords=new Map<string,ImageReviewRecord>();
  const pipeline=await createMediaPipeline({root,now:()=>now,
    readPolicy:async()=>({enabled:true,epoch:'fixture',host:'files.example.test',expiresAt:1700000060000}),
    retrieve:async()=>({bytes,mime:'image/png'}),
    normalize:async()=>Buffer.concat([Buffer.from(JSON.stringify({
      mime:'image/png',width:1,height:1,byteLength:bytes.length})+'\n'),bytes])
  });
  const asset=await pipeline.ingest({image:{file_id:'fixture',download_url:'https://files.example.test/fixture',mime_type:'image/png'},alt_text:'Synthetic ALT'},
    async()=>({context:ctx,scopes:['social:read','social:media:ingest']}));
  const sessions=new OwnerSessions(async p=>p===password,()=>now);
  const token=await sessions.login(password);assert.ok(token);
  const review=await createOfflineImageReview({root,now:()=>now,sessions,
    resolveAccount:async()=>account,
    draftPort:{
      async insertOne(r){if(draftRecords.has(r._id))throw Error('duplicate');draftRecords.set(r._id,structuredClone(r));},
      async findOne(w,id,n){const r=draftRecords.get(id);return r&&r.workspaceId===w&&r.purgeAt.getTime()>n?structuredClone(r):null;}
    },
    reviewPort:{
      async insertOne(r){if(reviewRecords.has(r._id))throw Error('duplicate');reviewRecords.set(r._id,structuredClone(r));},
      async findOne(w,d,p){const r=reviewRecords.get(p);return r&&r.workspaceId===w&&r.draftId===d?structuredClone(r):null;}
    }
  });
  const server=review.createServer(async()=>{if(revoked)throw Error('revoked');return {context:ctx,scopes};});
  const client=new Client({name:'offline-composition-test',version:'1.0.0'});
  const [a,b]=InMemoryTransport.createLinkedPair();await server.connect(a);await client.connect(b);
  const call=(name:string,args:Record<string,unknown>)=>client.callTool({name,arguments:args});
  const create=()=>call('social_create_image_draft',{text:fixtureText,assetId:asset.assetId});
  return {root,asset,review,server,client,token,draftRecords,reviewRecords,call,create,
    setScopes:(s:string[])=>{scopes=s;},revoke:()=>{revoked=true;},
    changeAccount:()=>{account='linkedin-personal:'+'c'.repeat(64);},
    setNow:(n:number)=>{now=n;},sweep:()=>sweepMediaAssets(root,()=>now)};
}
function payload(r:unknown){
  const result=r as {isError?:boolean;content:{type:string;text:string}[]};
  assert.notEqual(result.isError,true);
  return JSON.parse(result.content[0].text);
}

test('ingested synthetic asset flows into immutable SDK draft and independent owner review',async()=>fixture(async f=>{
  const tools=await f.client.listTools();
  assert.deepEqual(tools.tools.map(t=>t.name).sort(),[
    'social_create_image_draft','social_get_image_receipt','social_preview_image_post']);
  const draft=payload(await f.create());
  assert.equal(draft.text,fixtureText);
  assert.equal(draft.image.sha256,f.asset.sha256);
  assert.equal(draft.image.assetId,f.asset.assetId);
  assert.equal(draft.image.altText,'Synthetic ALT');
  assert.equal(draft.executionEligible,false);
  assert.equal(draft.publicationEnabled,false);
  assert.ok(draft.expiresAt<=f.asset.expiresAt);
  const ids={draftId:draft.draftId,planId:draft.planId};
  assert.deepEqual(payload(await f.call('social_preview_image_post',ids)),draft);
  assert.equal(f.reviewRecords.size,0);
  const view=await f.review.review(ui,f.token,draft.draftId,draft.planId);
  assert.ok(view.body.includes('data:image/png;base64,'+bytes.toString('base64')));
  assert.ok(view.body.includes('Synthetic image draft &lt;test&gt;'));
  const csrf=/name="csrf" value="([a-f0-9]{64})"/.exec(view.body)?.[1];assert.ok(csrf);
  const args=[f.token,draft.draftId,draft.planId,draft.hash,csrf,'yes'] as const;
  await assert.rejects(f.review.approve(ctx,...args));
  const results=await Promise.allSettled([f.review.approve(ui,...args),f.review.approve(ui,...args)]);
  assert.equal(results.filter(x=>x.status==='fulfilled').length,1);
  assert.equal(f.reviewRecords.size,1);
  const receipt=payload(await f.call('social_get_image_receipt',ids));
  assert.equal(receipt.executionEligible,false);assert.equal(receipt.state,'reviewed');
  assert.equal(receipt.hash,draft.hash);assert.equal(receipt.imageSha256,f.asset.sha256);
  assert.ok(!JSON.stringify([...f.reviewRecords.values()]).includes(fixtureText));
  assert.ok(!JSON.stringify([...f.reviewRecords.values()]).includes('Synthetic ALT'));
  f.setNow(f.asset.expiresAt);assert.equal((await f.sweep()).expired,1);
  assert.deepEqual(await readdir(f.root),[]);
  assert.equal((await f.call('social_preview_image_post',ids)).isError,true);
  assert.equal(payload(await f.call('social_get_image_receipt',ids)).executionEligible,false);
}));

test('review boundary rejects mixed scopes, revocation and active storage lock',async()=>fixture(async f=>{
  for(const scopes of [['social:read'],['social:draft'],['social:read','social:draft','social:apply'],['social:read','social:read','social:draft'],['social:read','social:media:ingest']]){
    f.setScopes(scopes);assert.equal((await f.create()).isError,true);
  }
  assert.equal(f.draftRecords.size,0);
  f.setScopes(['social:read','social:draft']);
  const oversized=await f.call('social_create_image_draft',{text:fixtureText,assetId:f.asset.assetId,extra:Array.from({length:128},()=>({key:'fixture'}))});
  assert.equal(oversized.isError,true);assert.equal(f.draftRecords.size,0);
  const lock=join(f.root,'.smm-quota-lock');await mkdir(lock,{mode:0o700});
  try{assert.equal((await f.create()).isError,true);assert.equal(f.draftRecords.size,0);}
  finally{await rmdir(lock);}
  const draft=payload(await f.create());
  const ids={draftId:draft.draftId,planId:draft.planId};
  f.changeAccount();assert.equal((await f.call('social_preview_image_post',ids)).isError,true);
  await assert.rejects(f.review.review(ui,f.token,draft.draftId,draft.planId));
  f.revoke();assert.equal((await f.create()).isError,true);
  assert.equal(f.draftRecords.size,1);assert.equal(f.reviewRecords.size,0);
}));

test('draft never extends a nearly expired asset and expires at the same boundary',async()=>fixture(async f=>{
  f.setNow(f.asset.expiresAt-500);
  const draft=payload(await f.create());
  assert.equal(draft.expiresAt,f.asset.expiresAt);
  const ids={draftId:draft.draftId,planId:draft.planId};
  assert.deepEqual(payload(await f.call('social_preview_image_post',ids)),draft);
  f.setNow(f.asset.expiresAt);
  assert.equal((await f.sweep()).expired,1);
  assert.equal((await f.call('social_preview_image_post',ids)).isError,true);
  assert.equal((await f.create()).isError,true);
  assert.equal(f.draftRecords.size,1);
  assert.equal(f.reviewRecords.size,0);
}));
