// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Actual issuer introspection + private review SDK lab. No provider or production credentials.
import assert from 'node:assert/strict';
import { mkdtemp,mkdir,chmod,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createIntrospector } from '../src/auth/introspection.ts';
import { createImageReviewOAuthPolicy,IMAGE_REVIEW_RESOURCE,IMAGE_REVIEW_KEYCLOAK_ISSUER,IMAGE_REVIEW_CLIENT } from '../src/auth/image-review-oauth.ts';
import { startImageReviewOAuthLab } from '../src/mcp/image-review-oauth-lab.ts';
import { createOfflineImageReview } from '../src/service/offline-image-review.ts';
import { PrivateImageStore } from '../src/storage/private-image-store.ts';
import { QuotaImageStore,DEFAULT_MEDIA_QUOTA } from '../src/storage/quota-image-store.ts';
import { OwnerSessions } from '../src/runtime/owner-session.ts';
import type { ImageDraftRecord } from '../src/storage/image-draft-storage.ts';
import type { ImageReviewRecord } from '../src/storage/image-review-ledger.ts';

if(process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted'||process.env.SMM_IMAGE_ISSUER_LAB!=='1')throw Error('CI only');
const chunks:Buffer[]=[];let total=0;
for await(const chunk of process.stdin){
  const b=Buffer.from(chunk);total+=b.length;
  if(total>65536)throw Error('fixture input limit');
  chunks.push(b);
}
const c=JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
  mode:'active'|'revoked';tokens:Record<string,string>;endpoint:string;clientId:string;clientSecret:string;expectedSubject:string
};
if(c.endpoint!==IMAGE_REVIEW_KEYCLOAK_ISSUER+'/protocol/openid-connect/token/introspect'||
   c.clientId!==IMAGE_REVIEW_RESOURCE||!/^[a-f0-9]{64}$/.test(c.clientSecret)||
   !/^[a-f0-9-]{36}$/.test(c.expectedSubject)||!['active','revoked'].includes(c.mode))
  throw Error('unexpected fixture config');

const workspace='smm-owner-workspace';
const introspect=createIntrospector({endpoint:c.endpoint,clientId:c.clientId,clientSecret:c.clientSecret,timeoutMs:5000});
const policy=createImageReviewOAuthPolicy({keycloakLab:true,introspect,
  resolveBinding:async(i,s)=>i===IMAGE_REVIEW_KEYCLOAK_ISSUER&&s===c.expectedSubject?
    {actorId:'smm-owner',workspaceId:workspace,enabled:true}:null});
const header=(token:string)=>'Bearer '+token;
const checkToken=(token:string)=>typeof token==='string'&&token.length>0&&token.length<=8192;

async function main(){
  const required=c.mode==='active'?['draft','read','other','refreshed']:['revoked'];
  assert.equal(Object.keys(c.tokens).length,required.length);
  assert.ok(required.every(k=>checkToken(c.tokens[k])),'missing fixture token');
  if(c.mode==='revoked'){
    const claims=await introspect(c.tokens.revoked) as Record<string,unknown>;
    console.log('REVOKED_ACCESS_INTROSPECTION '+JSON.stringify({inactive:claims.active===false}));
    assert.equal(claims.active,false,'revoked access token remains active');
    const result=await policy.authorize(header(c.tokens.revoked));
    assert.ok(!result.ok&&result.status===401,'revoked token accepted');
    return;
  }
  for(const name of required){
    const claims=await introspect(c.tokens[name]) as Record<string,unknown>;
    // Record only booleans and fixture labels; do not normalize or replace claims.
    const expectedClient=name==='other'?'smm-other-review-lab':IMAGE_REVIEW_CLIENT;
    const checks={active:claims.active===true,issuer:claims.iss===IMAGE_REVIEW_KEYCLOAK_ISSUER,
      audience:claims.aud===IMAGE_REVIEW_RESOURCE||(Array.isArray(claims.aud)&&claims.aud.length===1&&claims.aud[0]===IMAGE_REVIEW_RESOURCE),
      subject:claims.sub===c.expectedSubject,clientId:claims.client_id===expectedClient,
      azp:claims.azp===undefined||claims.azp===expectedClient,
      scopes:typeof claims.scope==='string'&&claims.scope.split(' ').sort().join(' ')=== (name==='read'?'social:read':'social:draft social:read')};
    console.log('IMAGE_REAL_ISSUER_CLAIMS '+JSON.stringify({fixture:name,...checks}));
    assert.ok(Object.values(checks).every(Boolean),'real introspection claim mismatch: '+name);
  }

  const dir=await mkdtemp(join(tmpdir(),'smm-real-review-'));
  let lab:Awaited<ReturnType<typeof startImageReviewOAuthLab>>|undefined;
  try{
    await chmod(dir,0o700);
    const root=join(dir,'media-assets');await mkdir(root,{mode:0o700});
    const bytes=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGPQLIwEAAG6APQlexPzAAAAAElFTkSuQmCC','base64');
    const store=new QuotaImageStore(root,await PrivateImageStore.connect(root),DEFAULT_MEDIA_QUOTA);
    const asset=await store.putNormalized(workspace,{bytes,mime:'image/png',width:1,height:1,altText:'Synthetic real issuer ALT'},600000);
    const drafts=new Map<string,ImageDraftRecord>(),reviews=new Map<string,ImageReviewRecord>();
    const sessions=new OwnerSessions(async p=>p==='b'.repeat(64));
    const review=await createOfflineImageReview({root,sessions,resolveAccount:async()=>'linkedin-personal:'+'a'.repeat(64),
      draftPort:{async insertOne(r){if(drafts.has(r._id))throw Error('duplicate');drafts.set(r._id,structuredClone(r));},
        async findOne(w,id,n){const r=drafts.get(id);return r&&r.workspaceId===w&&r.purgeAt.getTime()>n?structuredClone(r):null;}},
      reviewPort:{async insertOne(r){if(reviews.has(r._id))throw Error('duplicate');reviews.set(r._id,structuredClone(r));},
        async findOne(w,d,p){const r=reviews.get(p);return r&&r.workspaceId===w&&r.draftId===d?structuredClone(r):null;}}});
    lab=await startImageReviewOAuthLab(policy,review);
    const metadata=await fetch(lab.metadataUrl);assert.equal(metadata.status,200);
    const md=await metadata.json() as {resource:string;authorization_servers:string[]};
    assert.equal(md.resource,IMAGE_REVIEW_RESOURCE);
    assert.deepEqual(md.authorization_servers,[IMAGE_REVIEW_KEYCLOAK_ISSUER]);
    let seq=0;
    async function rpc(token:string,method:string,params:unknown={}){
      const res=await fetch(lab!.url,{method:'POST',headers:{authorization:header(token),
        'content-type':'application/json',accept:'application/json, text/event-stream','mcp-protocol-version':'2025-03-26'},
        body:JSON.stringify({jsonrpc:'2.0',id:++seq,method,params}),signal:AbortSignal.timeout(12000)});
      return {status:res.status,json:await res.json() as any};
    }
    const call=(token:string,name:string,args:unknown)=>rpc(token,'tools/call',{name,arguments:args});
    const create=(token:string)=>call(token,'social_create_image_draft',{text:'Synthetic real issuer draft',assetId:asset.image.assetId});
    assert.equal((await rpc(c.tokens.other,'tools/list')).status,401,'different client token accepted');
    assert.equal((await create(c.tokens.read)).status,403,'read grant permitted a write');
    for(const t of [c.tokens.draft,c.tokens.read,c.tokens.refreshed]){
      const list=await rpc(t,'tools/list');assert.equal(list.status,200);
      assert.deepEqual(list.json.result.tools.map((x:{name:string})=>x.name).sort(),
        ['social_create_image_draft','social_get_image_receipt','social_preview_image_post']);
    }
    for(const tool of ['social_apply_publish','social_ingest_image','social_approve_image','social_create_draft'])
      assert.equal((await call(c.tokens.refreshed,tool,{})).status,403);
    assert.equal(drafts.size,0);assert.equal(reviews.size,0);
    const created=await create(c.tokens.refreshed);assert.equal(created.status,200);assert.notEqual(created.json.result.isError,true);
    const draft=JSON.parse(created.json.result.content[0].text);
    assert.equal(draft.image.sha256,asset.image.sha256);
    assert.equal(draft.executionEligible,false);assert.equal(draft.publicationEnabled,false);
    const ids={draftId:draft.draftId,planId:draft.planId};
    const preview=await call(c.tokens.read,'social_preview_image_post',ids);
    assert.equal(preview.status,200);assert.deepEqual(JSON.parse(preview.json.result.content[0].text),draft);
    // OAuth tokens cannot perform owner confirmation. Only an independent synthetic owner session can.
    const owner=await sessions.login('b'.repeat(64));assert.ok(owner);
    const ui={actorId:'smm-owner',workspaceId:workspace,channel:'owner-ui' as const};
    const page=await review.review(ui,owner,draft.draftId,draft.planId);
    const csrf=/name="csrf" value="([a-f0-9]{64})"/.exec(page.body)?.[1];assert.ok(csrf);
    await review.approve(ui,owner,draft.draftId,draft.planId,draft.hash,csrf,'yes');
    const receipt=await call(c.tokens.read,'social_get_image_receipt',ids);
    assert.equal(receipt.status,200);assert.equal(JSON.parse(receipt.json.result.content[0].text).executionEligible,false);
    assert.equal(drafts.size,1);assert.equal(reviews.size,1);
    console.log('IMAGE_REAL_ISSUER_SDK_REVIEW_ONLY_OK');
  }finally{try{await lab?.close();}finally{await rm(dir,{recursive:true,force:true});}}
}
try{await main();}
catch{console.error('IMAGE REAL ISSUER CHECK FAILED');process.exitCode=1;}
