// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Regression: retained media OAuth grant after a rollback cannot invoke any side effect.
import test from 'node:test';
import assert from 'node:assert/strict';
import {McpResourcePolicy} from '../src/auth/mcp-resource.ts';
import {startOAuthHttpLab} from '../src/mcp/oauth-http-lab.ts';
import {authorizationMetadata,selectRoute,validOAuthForm,resource,issuer,clientId,authorizationPath} from '../src/runtime/connection-routing.ts';
import type {PublicationService} from '../src/service/publication-service.ts';
const callback='https://chatgpt.com/connector/oauth/synthetic';
const media='social:read social:media:ingest';
const text='social:read social:draft social:apply';
const query=(scope:string)=>authorizationPath+'?'+new URLSearchParams({client_id:clientId,response_type:'code',redirect_uri:callback,scope,state:'fixture',code_challenge:'a'.repeat(43),code_challenge_method:'S256',resource});
const basic='Basic '+Buffer.from(clientId+':fixture').toString('base64');
const refresh=(scope:string)=>new URLSearchParams({grant_type:'refresh_token',refresh_token:'fixture',scope}).toString();
const identity={actorId:'smm-owner',workspaceId:'smm-owner-workspace',enabled:true};
const claims={active:true,iss:issuer,sub:'owner',aud:resource,exp:Math.floor(Date.now()/1000)+3600};
test('rollback-compatible routing accepts exact media grant but not mixed or unknown scopes',()=>{
 for(const mode of ['status','drafts','publication'] as const){
   assert.equal(selectRoute('GET',query(media),callback,mode),null);
   assert.ok(selectRoute('GET',query(media),callback,mode,false,true));
   assert.ok(selectRoute('GET',query('social:media:ingest social:read'),callback,mode,false,true));
   assert.ok(authorizationMetadata(mode,false,true).scopes_supported.includes('social:media:ingest'));
   assert.ok(validOAuthForm('token',refresh(media),callback,basic,mode,false,true));
   for(const scope of [media+' social:apply',media+' social:draft',media+' social:read','social:media:ingest',media+' unknown',media+' ']){
     assert.equal(selectRoute('GET',query(scope),callback,mode,false,true),null);
     assert.equal(validOAuthForm('token',refresh(scope),callback,basic,mode,false,true),false);
   }
   assert.equal(selectRoute('GET',query(media),callback+'wrong',mode,false,true),null);
 }
 assert.ok(selectRoute('GET',query(text),callback,'publication',false,true));
 assert.equal(selectRoute('GET',query(media),callback,'status',true,true),null);
});
test('retained media grant in publication mode grants only status, never draft/preview/receipt/apply/ingest',async()=>{
 const p=new McpResourcePolicy({resource,issuer},{linkedInPublication:true,retainedMediaCompatibility:true,introspect:async t=>({...claims,scope:t==='media'?media:t==='text'?text:t==='mixed'?media+' social:draft':t==='space'?media+' ':'social:read',active:t!=='revoked'}),resolveBinding:async()=>identity});
 for(const tool of [undefined,'social_get_status']){
   const r=await p.authorize('Bearer media',tool);
   assert.ok(r.ok&&r.compatibilityOnly);
 }
 for(const tool of ['social_create_draft','social_plan_publish','social_preview_post','social_get_receipt','social_apply_publish','social_ingest_image'])assert.equal((await p.authorize('Bearer media',tool)).ok,false);
 for(const token of ['mixed','space','revoked'])assert.equal((await p.authorize('Bearer '+token)).ok,false);
 assert.equal((await p.authorize('Bearer text','social_apply_publish')).ok,true);
 assert.equal((await p.authorize('Bearer text','social_get_status')).ok,false);
 assert.equal((await p.authorize('Bearer read','social_apply_publish')).ok,false);
});
test('real SDK fallback shows only connection status and has no media pipeline or provider access',async()=>{
 const policy=new McpResourcePolicy({resource,issuer},{connectionOnly:true,draftOnly:true,retainedMediaCompatibility:true,introspect:async t=>({...claims,scope:media,active:t==='media'}),resolveBinding:async()=>identity});
 const forbidden=new Proxy({} as PublicationService,{get(){throw Error('provider must never be reached')}});
 const app=await startOAuthHttpLab(forbidden,policy,{connectionOnly:true,draftOnly:true});
 const rpc=async(method:string,params:unknown={})=>{
   const r=await fetch(app.url,{method:'POST',headers:{authorization:'Bearer media','content-type':'application/json',accept:'application/json, text/event-stream','mcp-protocol-version':'2025-03-26'},body:JSON.stringify({jsonrpc:'2.0',id:1,method,params})});
   return {status:r.status,json:await r.json() as any};
 };
 try{
   const list=await rpc('tools/list');assert.equal(list.status,200);assert.deepEqual(list.json.result.tools.map((v:{name:string})=>v.name),['social_get_status']);
   const status=await rpc('tools/call',{name:'social_get_status',arguments:{}});assert.equal(status.status,200);assert.equal(status.json.result.structuredContent.publicationEnabled,false);
   for(const name of ['social_ingest_image','social_apply_publish','social_create_draft'])assert.equal((await rpc('tools/call',{name,arguments:{}})).status,403);
 }finally{await app.close();}
});
