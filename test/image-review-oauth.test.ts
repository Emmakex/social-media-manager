// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Actual loopback SDK transport, synthetic issuer claims and private disk fixture.
// No real token, network issuer, browser login, provider or public deployment.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,mkdir,chmod,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createImageReviewOAuthPolicy,IMAGE_REVIEW_RESOURCE,IMAGE_REVIEW_ISSUER,IMAGE_REVIEW_CLIENT } from '../src/auth/image-review-oauth.ts';
import { startImageReviewOAuthLab } from '../src/mcp/image-review-oauth-lab.ts';
import { createOfflineImageReview } from '../src/service/offline-image-review.ts';
import { PrivateImageStore } from '../src/storage/private-image-store.ts';
import { QuotaImageStore,DEFAULT_MEDIA_QUOTA } from '../src/storage/quota-image-store.ts';
import { OwnerSessions } from '../src/runtime/owner-session.ts';
import type { ImageDraftRecord } from '../src/storage/image-draft-storage.ts';
import type { ImageReviewRecord } from '../src/storage/image-review-ledger.ts';

const workspace='smm-owner-workspace';
const bytes=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGPQLIwEAAG6APQlexPzAAAAAElFTkSuQmCC','base64');
const account='linkedin-personal:'+'a'.repeat(64);
const binding={actorId:'smm-owner',workspaceId:workspace,enabled:true};
const grant='social:read social:draft';

test('review OAuth lab rejects wrong identity, audience, client, scopes and revoked request before any write',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'smm-review-oauth-'));
  let lab:Awaited<ReturnType<typeof startImageReviewOAuthLab>>|undefined;
  try{
    await chmod(dir,0o700);
    const root=join(dir,'media-assets');await mkdir(root,{mode:0o700});
    let now=Date.now();
    const store=new QuotaImageStore(root,await PrivateImageStore.connect(root,()=>now),DEFAULT_MEDIA_QUOTA,()=>now);
    const asset=await store.putNormalized(workspace,{bytes,mime:'image/png',width:1,height:1,altText:'Synthetic ALT'},600000);
    const drafts=new Map<string,ImageDraftRecord>(),reviews=new Map<string,ImageReviewRecord>();
    const sessions=new OwnerSessions(async p=>p==='b'.repeat(64),()=>now);
    const review=await createOfflineImageReview({root,now:()=>now,sessions,
      resolveAccount:async()=>account,
      draftPort:{
        async insertOne(r){if(drafts.has(r._id))throw Error('duplicate');drafts.set(r._id,structuredClone(r));},
        async findOne(w,id,n){const r=drafts.get(id);return r&&r.workspaceId===w&&r.purgeAt.getTime()>n?structuredClone(r):null;}
      },
      reviewPort:{
        async insertOne(r){if(reviews.has(r._id))throw Error('duplicate');reviews.set(r._id,structuredClone(r));},
        async findOne(w,d,p){const r=reviews.get(p);return r&&r.workspaceId===w&&r.draftId===d?structuredClone(r):null;}
      }
    });
    let revoked=false,ownerEnabled=true,transientChecks=0;
    const valid=()=>({active:true,iss:IMAGE_REVIEW_ISSUER,sub:'synthetic-owner',
      aud:IMAGE_REVIEW_RESOURCE,client_id:IMAGE_REVIEW_CLIENT,azp:IMAGE_REVIEW_CLIENT,
      exp:Math.floor(now/1000)+60,scope:grant});
    const policy=createImageReviewOAuthPolicy({now:()=>now,
      resolveBinding:async(iss,sub)=>iss===IMAGE_REVIEW_ISSUER&&sub==='synthetic-owner'?{...binding,enabled:ownerEnabled}:
        sub==='foreign'?{actorId:'foreign',workspaceId:workspace,enabled:true}:null,
      introspect:async t=>{
        const c=valid();
        switch(t){
          case 'draft':return {...c,active:!revoked};
          case 'read':return {...c,scope:'social:read'};
          case 'foreign':return {...c,sub:'foreign'};
          case 'wrong-audience':return {...c,aud:'https://social.kairoseth.com/mcp'};
          case 'multi-audience':return {...c,aud:[IMAGE_REVIEW_RESOURCE,'https://social.kairoseth.com/mcp']};
          case 'wrong-client':return {...c,client_id:'smm-chatgpt'};
          case 'wrong-azp':return {...c,azp:'smm-chatgpt'};
          case 'wrong-issuer':return {...c,iss:'https://social.kairoseth.com/realms/smm'};
          case 'expired':return {...c,exp:Math.floor(now/1000)};
          case 'future':return {...c,nbf:Math.floor(now/1000)+60};
          case 'mixed':return {...c,scope:grant+' social:apply'};
          case 'ingest':return {...c,scope:'social:read social:media:ingest'};
          case 'duplicate':return {...c,scope:grant+' social:read'};
          case 'space':return {...c,scope:'social:read  social:draft'};
          case 'no-read':return {...c,scope:'social:draft'};
          case 'transient':return {...c,active:++transientChecks===1};
          case 'unavailable':throw Error('issuer offline');
          default:return {active:false};
        }
      }
    });
    lab=await startImageReviewOAuthLab(policy,review);
    const metadata=await fetch(lab.metadataUrl);assert.equal(metadata.status,200);
    assert.deepEqual(await metadata.json(),{resource:IMAGE_REVIEW_RESOURCE,authorization_servers:[IMAGE_REVIEW_ISSUER],
      scopes_supported:['social:draft','social:read'],bearer_methods_supported:['header']});
    let seq=0;
    const rpc=async(token:string|undefined,method:string,params:unknown={},headers:Record<string,string>={})=>{
      const r=await fetch(lab!.url,{method:'POST',headers:{...(token?{authorization:'Bearer '+token}:{}),
        'content-type':'application/json',accept:'application/json, text/event-stream','mcp-protocol-version':'2025-03-26',...headers},
        body:JSON.stringify({jsonrpc:'2.0',id:++seq,method,params})});
      return {status:r.status,challenge:r.headers.get('www-authenticate'),json:await r.json() as any};
    };
    const call=(token:string,name:string,args:unknown)=>rpc(token,'tools/call',{name,arguments:args});
    const create=(token:string)=>call(token,'social_create_image_draft',{text:'Synthetic OAuth draft',assetId:asset.image.assetId});
    for(const token of [undefined,'invalid','foreign','wrong-audience','multi-audience','wrong-client','wrong-azp','wrong-issuer','expired','future','unavailable']){
      const r=await rpc(token,'tools/list');assert.equal(r.status,401);assert.match(r.challenge??'',/invalid_token/);
    }
    for(const token of ['mixed','ingest','duplicate','space','no-read'])assert.equal((await rpc(token,'tools/list')).status,403);
    const missing=await create('read');assert.equal(missing.status,403);assert.match(missing.challenge??'',/scope="social:draft"/);
    const listed=await rpc('read','tools/list');assert.equal(listed.status,200);
    assert.deepEqual(listed.json.result.tools.map((t:{name:string})=>t.name).sort(),
      ['social_create_image_draft','social_get_image_receipt','social_preview_image_post']);
    for(const name of ['social_apply_publish','social_ingest_image','social_create_draft','social_approve_image','social_plan_publish'])
      assert.equal((await call('draft',name,{})).status,403);
    const rejected=await create('transient');assert.equal(rejected.status,200);assert.equal(rejected.json.result.isError,true);
    assert.equal(transientChecks,2);
    ownerEnabled=false;assert.equal((await create('draft')).status,401);ownerEnabled=true;
    const cookie=await rpc('draft','tools/list',{}, {cookie:'__Host-smm-image-owner=synthetic'});assert.equal(cookie.status,400);
    assert.equal((await rpc('draft','tools/list',{}, {origin:'https://other.example'})).status,403);
    assert.equal(drafts.size,0);assert.equal(reviews.size,0);

    const created=await create('draft');assert.equal(created.status,200);assert.notEqual(created.json.result.isError,true);
    const d=JSON.parse(created.json.result.content[0].text);
    assert.equal(d.image.sha256,asset.image.sha256);assert.equal(d.executionEligible,false);
    assert.equal(d.publicationEnabled,false);assert.equal(drafts.size,1);
    const ids={draftId:d.draftId,planId:d.planId};
    const preview=await call('read','social_preview_image_post',ids);
    assert.equal(preview.status,200);assert.deepEqual(JSON.parse(preview.json.result.content[0].text),d);
    const absent=await call('read','social_get_image_receipt',ids);assert.equal(absent.json.result.isError,true);
    // Browser review remains an independent owner session, not a bearer-token operation.
    const token=await sessions.login('b'.repeat(64));assert.ok(token);
    const ui={actorId:'smm-owner',workspaceId:workspace,channel:'owner-ui' as const};
    const page=await review.review(ui,token,d.draftId,d.planId);
    const csrf=/name="csrf" value="([a-f0-9]{64})"/.exec(page.body)?.[1];assert.ok(csrf);
    await review.approve(ui,token,d.draftId,d.planId,d.hash,csrf,'yes');
    const receipt=await call('read','social_get_image_receipt',ids);
    assert.equal(receipt.status,200);assert.equal(JSON.parse(receipt.json.result.content[0].text).executionEligible,false);
    revoked=true;assert.equal((await create('draft')).status,401);
    assert.equal(drafts.size,1);assert.equal(reviews.size,1);
    console.log('IMAGE_REVIEW_OAUTH_RESOURCE_ISOLATION_OK_NO_PUBLICATION');
  }finally{await lab?.close();await rm(dir,{recursive:true,force:true});}
});
