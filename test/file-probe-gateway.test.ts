// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { authorizationMetadata,authorizationPath,clientId,resource,selectRoute,validOAuthForm } from '../src/runtime/connection-routing.ts';
import { McpResourcePolicy } from '../src/auth/mcp-resource.ts';
import { startOAuthHttpLab } from '../src/mcp/oauth-http-lab.ts';
import type { PublicationService } from '../src/service/publication-service.ts';
const cfg={resource:'https://social.example.test/mcp',issuer:'https://identity.example.test/'};
const deniedService=new Proxy({} as PublicationService,{get(){throw Error('publication must not be accessed');}});
const file={file_id:'synthetic-id',download_url:'https://example.invalid/file?secret=synthetic-secret',mime_type:'image/png'};
function policy(enabled:boolean,byteProbe=false){
  return new McpResourcePolicy(cfg,{connectionOnly:true,draftOnly:true,fileProbe:enabled,byteProbe,
    introspect:async token=>({active:['valid','no-read','full','unknown','duplicate','missing-draft'].includes(token),iss:cfg.issuer,sub:'synthetic-owner',aud:cfg.resource,exp:Math.floor(Date.now()/1000)+60,scope:({'no-read':'social:draft',full:'social:read social:draft social:apply',unknown:'social:read unknown',duplicate:'social:read social:read','missing-draft':'social:read social:apply'} as Record<string,string>)[token]??'social:read'}),
    resolveBinding:async()=>({actorId:'smm-owner',workspaceId:'smm-owner-workspace',enabled:true})});
}
async function rpc(url:URL,method:string,params:unknown={},token?:string){
  const r=await fetch(url,{method:'POST',headers:{'content-type':'application/json',accept:'application/json, text/event-stream',...(token?{authorization:'Bearer '+token}:{})},body:JSON.stringify({jsonrpc:'2.0',id:1,method,params})});
  return {status:r.status,body:await r.json()};
}
test('real HTTP OAuth diagnostic exposes only status and reference probe, with no transfer or publish',async()=>{
  const app=await startOAuthHttpLab(deniedService,policy(true),{connectionOnly:true,draftOnly:true,fileProbe:true});
  try{
    assert.equal((await rpc(app.url,'tools/list')).status,401);
    const list=await rpc(app.url,'tools/list',{},'valid');
    assert.equal(list.status,200);
    assert.deepEqual(list.body.result.tools.map((t:{name:string})=>t.name).sort(),['social_check_image_reference','social_get_status']);
    const probe=list.body.result.tools.find((t:{name:string})=>t.name==='social_check_image_reference');
    assert.deepEqual(probe._meta['openai/fileParams'],['image']);
    const invoke=(token:string)=>rpc(app.url,'tools/call',{name:'social_check_image_reference',arguments:{image:file}},token);
    assert.equal((await invoke('no-read')).status,403);
    for(const t of ['unknown','duplicate','missing-draft'])assert.equal((await invoke(t)).status,403);
    const full=await rpc(app.url,'tools/list',{},'full');
    assert.equal(full.status,200);assert.deepEqual(full.body.result.tools.map((t:{name:string})=>t.name).sort(),['social_check_image_reference','social_get_status']);
    const r=await invoke('full');assert.equal(r.status,200);
    assert.equal(r.body.result.isError,undefined);
    const data=JSON.parse(r.body.result.content[0].text);
    assert.deepEqual(data,{referenceReceived:true,declaredImageMime:'image/png',downloadHost:'example.invalid',bytesRetrieved:false,provenanceVerified:false,publicationEnabled:false});
    assert.ok(!JSON.stringify(r).includes('synthetic-secret'));
    for(const name of ['social_apply_publish','social_apply_image_publish','social_create_draft','social_upload_image'])assert.equal((await rpc(app.url,'tools/call',{name,arguments:{}},'full')).status,403);
  }finally{await app.close();}
});
test('default status is unchanged; mismatched and publication policies cannot enable probe',async()=>{
  const p=policy(false);
  await assert.rejects(startOAuthHttpLab(deniedService,p,{connectionOnly:true,draftOnly:true,fileProbe:true}));
  await assert.rejects(startOAuthHttpLab(deniedService,policy(true),{connectionOnly:true,draftOnly:true}));
  assert.throws(()=>new McpResourcePolicy(cfg,{fileProbe:true,linkedInPublication:true,introspect:async()=>null,resolveBinding:async()=>null}));
  const app=await startOAuthHttpLab(deniedService,p,{connectionOnly:true,draftOnly:true});
  try{
    const list=await rpc(app.url,'tools/list',{},'valid');
    assert.deepEqual(list.body.result.tools.map((t:{name:string})=>t.name),['social_get_status']);
    assert.equal((await rpc(app.url,'tools/call',{name:'social_check_image_reference',arguments:{image:file}},'valid')).status,403);
  }finally{await app.close();}
});

test('probe accepts existing OAuth scopes at authorization and refresh without relaxing callback, client or PKCE',()=>{
  const callback='https://chatgpt.com/connector/oauth/synthetic-callback';
  const full='social:read social:draft social:apply';
  const q=new URLSearchParams({response_type:'code',client_id:clientId,redirect_uri:callback,scope:full,
    code_challenge:'a'.repeat(43),code_challenge_method:'S256',resource,state:'synthetic-state',ui_locales:'es-ES'});
  const route=()=>authorizationPath+'?'+q;
  assert.equal(selectRoute('GET',route(),callback,'status'),null);
  assert.equal(selectRoute('GET',route(),callback,'status',true)?.target,'issuer');
  for(const scope of ['social:read','social:read social:draft',full]){
    q.set('scope',scope);assert.equal(selectRoute('GET',route(),callback,'status',true)?.target,'issuer');
  }
  for(const scope of ['social:apply','social:read social:apply','social:read unknown','social:read social:read']){
    q.set('scope',scope);assert.equal(selectRoute('GET',route(),callback,'status',true),null);
  }
  q.set('scope',full);q.set('redirect_uri','https://example.invalid/');assert.equal(selectRoute('GET',route(),callback,'status',true),null);
  q.set('redirect_uri',callback);q.set('code_challenge_method','plain');assert.equal(selectRoute('GET',route(),callback,'status',true),null);
  const auth='Basic '+Buffer.from(clientId+':synthetic-secret').toString('base64');
  const refresh=new URLSearchParams({grant_type:'refresh_token',refresh_token:'synthetic',resource,scope:full});
  assert.equal(validOAuthForm('token',refresh.toString(),callback,auth,'status',true),true);
  assert.equal(validOAuthForm('token',refresh.toString(),callback,auth,'status'),false);
  refresh.set('scope','social:read unknown');assert.equal(validOAuthForm('token',refresh.toString(),callback,auth,'status',true),false);
  assert.deepEqual(authorizationMetadata('status',true).scopes_supported,full.split(' '));
  assert.deepEqual(policy(true).metadata().scopes_supported,full.split(' '));
  assert.deepEqual(authorizationMetadata('status').scopes_supported,['social:read']);
  assert.deepEqual(policy(false).metadata().scopes_supported,['social:read']);
});

test('optional byte probe is discoverable only with matching policy and cannot publish',async()=>{
  let calls=0;
  const byteProbe=async(url:string,mime?:string)=>{calls++;assert.equal(url,file.download_url);assert.equal(mime,'image/png');return {bytesRetrieved:true as const,byteLength:10,sha256:'a'.repeat(64),mime:'image/png' as const,provenanceVerified:false as const,publicationEnabled:false as const};};
  await assert.rejects(startOAuthHttpLab(deniedService,policy(true),{connectionOnly:true,draftOnly:true,fileProbe:true,byteProbe}));
  const app=await startOAuthHttpLab(deniedService,policy(true,true),{connectionOnly:true,draftOnly:true,fileProbe:true,byteProbe});
  try{
    const list=await rpc(app.url,'tools/list',{},'full');
    assert.deepEqual(list.body.result.tools.map((t:{name:string})=>t.name).sort(),['social_check_image_bytes','social_check_image_reference','social_get_status']);
    const invoke=(token:string)=>rpc(app.url,'tools/call',{name:'social_check_image_bytes',arguments:{image:file}},token);
    assert.equal((await invoke('no-read')).status,403);assert.equal(calls,0);
    const r=await invoke('full');assert.equal(r.status,200);assert.equal(calls,1);
    assert.equal(JSON.parse(r.body.result.content[0].text).bytesRetrieved,true);
    assert.ok(!JSON.stringify(r).includes('synthetic-secret'));
    assert.equal((await rpc(app.url,'tools/call',{name:'social_apply_publish',arguments:{}},'full')).status,403);
  }finally{await app.close();}
});
