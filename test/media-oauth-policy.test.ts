// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { McpResourcePolicy } from '../src/auth/mcp-resource.ts';
import { bindMediaRequest } from '../src/service/media-request-boundary.ts';
import { createMediaPipeline } from '../src/service/media-pipeline.ts';
import { mkdtemp,rm,readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { validMediaScopeString } from '../src/auth/media-scope.ts';
const cfg={resource:'https://social.example.test/mcp',issuer:'https://identity.example.test/'};
const now=1700000000000, full='social:read social:media:ingest';
const identity={actorId:'smm-owner',workspaceId:'smm-owner-workspace',enabled:true};
const base={active:true,iss:cfg.issuer,sub:'owner',aud:cfg.resource,exp:now/1000+60,scope:full};
function setup(patch:Record<string,unknown>={},binding=identity){
 let claims={...base,...patch};const deps={introspect:async(t:string)=>t==='owner-token'?claims:null,resolveBinding:async()=>binding,now:()=>now,mediaOnly:true,connectionOnly:true,draftOnly:true};
 return {policy:new McpResourcePolicy(cfg,deps),deps,revoke:()=>{claims={...claims,active:false}}};
}
const token='Bearer owner-token',tool='social_ingest_image';
test('media metadata advertises only read and ingest',()=>assert.deepEqual(setup().policy.metadata().scopes_supported,['social:read','social:media:ingest']));
test('valid owner grant permits only status, discovery and ingestion',async()=>{const p=setup().policy;for(const name of [undefined,'social_get_status',tool])assert.equal((await p.authorize(token,name)).ok,true);for(const name of ['social_apply_publish','social_create_draft','social_plan_publish','social_get_receipt','social_check_image_bytes','social_check_image_reference'])assert.equal((await p.authorize(token,name)).ok,false);});
test('read only is not ingestion authority',async()=>{const p=setup({scope:'social:read'}).policy;assert.equal((await p.authorize(token,'social_get_status')).ok,true);const r=await p.authorize(token,tool);assert.equal(r.ok,false);if(!r.ok)assert.match(r.challenge,/social:media:ingest/);});
test('mixed, duplicate and incomplete grants denied',async()=>{for(const scope of [full+' social:apply',full+' social:draft',full+' social:read','social:media:ingest','social:read unknown'])assert.equal((await setup({scope}).policy.authorize(token,tool)).ok,false);});
test('expired, revoked, wrong audience, issuer and malformed token fail closed',async()=>{for(const p of [{active:false},{exp:now/1000},{aud:'https://other.example.test'},{iss:'https://other.example.test/'},{nbf:now/1000+1}])assert.equal((await setup(p).policy.authorize(token,tool)).ok,false);assert.equal((await setup().policy.authorize('Bearer other-token',tool)).ok,false);});
test('media cannot coexist with diagnostics, drafts or publishing',()=>{for(const patch of [{connectionOnly:false},{draftOnly:false},{fileProbe:true},{byteProbe:true},{linkedInDraftOnly:true},{linkedInPublication:true}])assert.throws(()=>new McpResourcePolicy(cfg,{...setup().deps,...patch}));});
test('authorization entry scope accepts only the intended sets',()=>{for(const scope of ['social:read',full,'social:media:ingest social:read'])assert.equal(validMediaScopeString(scope),true);for(const scope of [null,'social:apply',full+' social:draft',full+' social:read',full+' '])assert.equal(validMediaScopeString(scope),false);});
test('disabled, foreign owner and wrong mode denied before pipeline',async()=>{let calls=0;const pipeline={ingest:async()=>{calls++;throw Error('unexpected')}};for(const binding of [{...identity,enabled:false},{...identity,actorId:'other'},{...identity,workspaceId:'other'}])await assert.rejects(bindMediaRequest(setup({},binding).policy,token,pipeline)({}));assert.throws(()=>bindMediaRequest(new McpResourcePolicy(cfg,{...setup().deps,mediaOnly:false}),token,pipeline));assert.equal(calls,0);});
const payload=Buffer.from([137,80,78,71,13,10,26,10,1,2,3]);
const output=Buffer.concat([Buffer.from(JSON.stringify({mime:'image/png',width:1,height:1,byteLength:payload.length})+'\n'),payload]);
const args={image:{file_id:'fixture',download_url:'https://files.example.test/image',mime_type:'image/png'},alt_text:'Fixture'};
async function lab(fn:(root:string)=>Promise<void>){const root=await mkdtemp(join(tmpdir(),'smm-media-oauth-'));try{await fn(root)}finally{await rm(root,{recursive:true,force:true})}}
function options(root:string){return {root,now:()=>now,readPolicy:async()=>({enabled:true,epoch:'lab',host:'files.example.test',expiresAt:now+60000}),retrieve:async()=>({bytes:payload,mime:'image/png' as const}),normalize:async()=>output};}
test('request-bound policy integrates with real quota store; no publication receipt',async()=>lab(async root=>{const p=await createMediaPipeline(options(root));const r=await bindMediaRequest(setup().policy,token,p)(args);assert.equal(r.publicationEnabled,false);assert.equal(r.provenanceVerified,false);assert.equal((await p.readForReview(r.assetId)).meta.image.sha256,r.sha256);assert.equal((await readdir(root)).length,1);}));
test('revocation during download denies persistence',async()=>lab(async root=>{const f=setup();const p=await createMediaPipeline({...options(root),retrieve:async()=>{f.revoke();return {bytes:payload,mime:'image/png'}}});await assert.rejects(bindMediaRequest(f.policy,token,p)(args));assert.deepEqual(await readdir(root),[]);}));
test('one pipeline shared across request handlers blocks concurrent ingestion',async()=>lab(async root=>{let start!:()=>void,finish!:()=>void;const started=new Promise<void>(r=>start=r),hold=new Promise<void>(r=>finish=r);const p=await createMediaPipeline({...options(root),retrieve:async()=>{start();await hold;return {bytes:payload,mime:'image/png'}}});const f=setup();const a=bindMediaRequest(f.policy,token,p)(args);await started;try{await assert.rejects(bindMediaRequest(f.policy,token,p)(args));}finally{finish();}await a;assert.equal((await readdir(root)).length,1);}));
