// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Synthetic owner session and SDK test; no credentials or provider requests.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash,randomUUID } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { parseImagePlan,imagePlanHash } from '../src/core/linkedin-image-plan.ts';
import { OwnerSessions } from '../src/runtime/owner-session.ts';
import { createOwnerImageExecutionAuthority } from '../src/service/owner-image-execution-authority.ts';
import { buildImageExecutionServer } from '../src/mcp/image-execution-tools.ts';
import { ImageExecutionLedger,type ImageExecutionRecord } from '../src/storage/image-execution-ledger.ts';
import type { GrantRecord } from '../src/storage/image-execution-grants.ts';
import type { ImageReviewRecord } from '../src/storage/image-review-ledger.ts';
import type { Context } from '../src/service/publication-service.ts';
const initial=1700000000000,workspace='smm-owner-workspace',accountId='linkedin-personal:'+'a'.repeat(64);
const ui:Context={actorId:'smm-owner',workspaceId:workspace,channel:'owner-ui'},mcp:Context={...ui,channel:'mcp'};
async function fixture(){
  let now=initial,epoch:string|null='e'.repeat(64),account=accountId,scopes=['social:read','social:draft','social:apply'],revoked=false;
  const bytes=Buffer.from('normalized image fixture'),plan=parseImagePlan({schema:'linkedin-single-image-v1',workspaceId:workspace,
    draftId:randomUUID(),planId:randomUUID(),accountId,revision:1,text:'Exact <text>',visibility:'PUBLIC',expiresAt:initial+120000,
    image:{assetId:randomUUID(),sha256:createHash('sha256').update(bytes).digest('hex'),byteLength:bytes.length,mime:'image/png',width:16,height:16,altText:'Exact ALT'}});
  const hash=imagePlanHash(plan),q={draftId:plan.draftId,planId:plan.planId,hash},ids={draftId:q.draftId,planId:q.planId};
  let evidence:ImageReviewRecord|null={_id:plan.planId,draftId:plan.draftId,workspaceId:workspace,accountId,approvedBy:'smm-owner',
    hash,imageSha256:plan.image.sha256,approvedAt:initial-1000,expiresAt:plan.expiresAt,schema:'linkedin-image-review-v1',state:'reviewed',executionEligible:false};
  const grants=new Map<string,GrantRecord>(),records=new Map<string,ImageExecutionRecord>();
  const sessions=new OwnerSessions(async p=>p==='b'.repeat(64),()=>now),token=await sessions.login('b'.repeat(64));assert.ok(token);
  const authority=createOwnerImageExecutionAuthority({sessions,now:()=>now,readActiveEpoch:async()=>epoch,resolveAccount:async()=>account,
    readPlan:async(w,d,p)=>w===workspace&&d===q.draftId&&p===q.planId?plan:null,
    reviews:{findOne:async(w,d,p)=>w===workspace&&d===q.draftId&&p===q.planId?evidence:null},
    grants:{async insertOne(r){if(grants.has(r._id))throw Error('duplicate');grants.set(r._id,structuredClone(r));},
      async findOne(w,d,p){const r=grants.get(p);return r&&r.workspaceId===w&&r.draftId===d?structuredClone(r):null;}},
    assets:{async read(w,id){assert.equal(w,workspace);assert.equal(id,plan.image.assetId);return {meta:{schema:'private-image-v1',workspaceId:w,createdAt:initial-1000,expiresAt:plan.expiresAt,image:plan.image},bytes};}}
  });
  const authorize=async()=>{if(revoked)throw Error('private token');return {context:mcp,scopes};};
  const ledger=new ImageExecutionLedger({async insertOne(r){if(records.has(r._id))throw Error('duplicate');records.set(r._id,structuredClone(r));},
    async compareAndAdvance(){throw Error('not used');},
    async findOne(w,d,p){const r=records.get(p);return r&&r.workspaceId===w&&r.draftId===d?structuredClone(r):null;}});
  let calls=0;
  const server=buildImageExecutionServer({authorize,ledger,apply:async(request,auth)=>{
    const s=await authority.resolver(auth)(request);calls++;
    // Fixture stops at exclusive claim, before any provider operation.
    await ledger.claim(s.plan,s.review,s.grant,s.epoch,now);
    return ledger.receipt(workspace,request.draftId,request.planId);
  }});
  const client=new Client({name:'image-execution-test',version:'1.0.0'}),[a,b]=InMemoryTransport.createLinkedPair();
  await server.connect(a);await client.connect(b);
  const getChallenge=async()=>{const v=await authority.review(ui,token,q.draftId,q.planId);
    assert.ok(v.body.includes('action="/owner/image/authorize-execution"'));
    assert.ok(v.body.includes('value="publish"'));assert.ok(v.body.includes('Exact &lt;text&gt;'));
    assert.ok(v.body.includes('data:image/png;base64,'+bytes.toString('base64')));
    const csrf=/name="csrf" value="([a-f0-9]{64})"/.exec(v.body)?.[1];assert.ok(csrf);return csrf;};
  return {q,ids,token,sessions,authority,grants,records,client,getChallenge,authorize,now:()=>now,
    calls:()=>calls,changeEpoch:(e:string|null)=>{epoch=e;},setNow:(n:number)=>{now=n;},
    changeAccount:()=>{account='linkedin-personal:'+'c'.repeat(64);},removeReview:()=>{evidence=null;},
    setScopes:(s:string[])=>{scopes=s;},revoke:()=>{revoked=true;},
    close:async()=>{await client.close();await server.close();}};
}
test('owner execution grant is distinct from review, exact plan-bound, single use and epoch-bound',async()=>{
  const f=await fixture();try{
    await assert.rejects(f.authority.resolver(f.authorize)(f.q));
    const ordinary=f.sessions.issue(f.token,{...f.q,expiresAt:initial+120000});
    await assert.rejects(f.authority.authorize(ui,f.token,f.q,ordinary,'publish'));
    let csrf=await f.getChallenge();
    await assert.rejects(f.authority.authorize(mcp,f.token,f.q,csrf,'publish'));
    await assert.rejects(f.authority.authorize(ui,f.token,f.q,csrf,'yes'));
    f.changeEpoch('f'.repeat(64));
    await assert.rejects(f.authority.authorize(ui,f.token,f.q,csrf,'publish'));
    csrf=await f.getChallenge();
    const results=await Promise.allSettled([f.authority.authorize(ui,f.token,f.q,csrf,'publish'),f.authority.authorize(ui,f.token,f.q,csrf,'publish')]);
    assert.equal(results.filter(x=>x.status==='fulfilled').length,1);assert.equal(f.grants.size,1);
    const s=await f.authority.resolver(f.authorize)(f.q);assert.equal(s.grant.hash,f.q.hash);assert.equal(s.grant.epoch,'f'.repeat(64));
    assert.equal(Object.hasOwn(s.grant,'_id'),false);await assert.rejects(f.getChallenge());
    f.changeEpoch(null);await assert.rejects(f.authority.resolver(f.authorize)(f.q));
  }finally{await f.close();}
});
test('isolated SDK exposes only execution and receipt; owner grant required; per-call access checked',async()=>{
  const f=await fixture();try{
    const tools=await f.client.listTools();
    assert.deepEqual(tools.tools.map(t=>t.name).sort(),['social_apply_image_publish','social_get_image_execution_receipt']);
    const apply=()=>f.client.callTool({name:'social_apply_image_publish',arguments:f.q});
    const receipt=()=>f.client.callTool({name:'social_get_image_execution_receipt',arguments:f.ids});
    assert.equal((await apply()).isError,true);assert.equal(f.calls(),0);
    const csrf=await f.getChallenge();const approved=await f.authority.authorize(ui,f.token,f.q,csrf,'publish');
    assert.equal(approved.publicationPerformed,false);
    for(const scopes of [['social:read'],['social:apply'],['social:read','social:apply'],['social:read','social:draft','social:apply','social:media:ingest']]){
      f.setScopes(scopes);assert.equal((await apply()).isError,true);
    }
    f.setScopes(['social:read','social:draft','social:apply']);
    assert.equal((await f.client.callTool({name:'social_apply_image_publish',arguments:{...f.q,grant:'invented'}})).isError,true);
    assert.equal(f.calls(),0);assert.notEqual((await apply()).isError,true);assert.equal(f.records.size,1);
    assert.equal((await apply()).isError,true);assert.equal(f.records.size,1);
    f.setScopes(['social:read']);assert.notEqual((await receipt()).isError,true);assert.equal((await apply()).isError,true);
    f.revoke();assert.equal((await receipt()).isError,true);
  }finally{await f.close();}
});
test('missing review, changed account and expired grant fail closed',async()=>{
  for(const mode of ['review','account','expiry'] as const){
    const f=await fixture();try{
      const csrf=await f.getChallenge();await f.authority.authorize(ui,f.token,f.q,csrf,'publish');
      if(mode==='review')f.removeReview();else if(mode==='account')f.changeAccount();else f.setNow(initial+120000);
      await assert.rejects(f.authority.resolver(f.authorize)(f.q));
    }finally{await f.close();}
  }
});
