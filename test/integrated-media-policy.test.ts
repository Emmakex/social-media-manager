// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { McpResourcePolicy } from '../src/auth/mcp-resource.ts';
import { resource,issuer,authorizationMetadata,selectRoute,authorizationPath,clientId } from '../src/runtime/connection-routing.ts';
test('one existing resource: text grants stay valid and media is separately scoped',async()=>{
  let scope='social:read social:draft social:apply';
  const p=new McpResourcePolicy({resource,issuer},{linkedInPublication:true,integratedMedia:true,
    introspect:async()=>({active:true,iss:issuer,aud:resource,sub:'fixture',exp:Math.floor(Date.now()/1000)+3600,scope}),
    resolveBinding:async()=>({actorId:'smm-owner',workspaceId:'smm-owner-workspace',enabled:true})});
  const call=(tool:string)=>p.authorize('Bearer fixture',tool);
  assert.equal((await call('social_apply_publish')).ok,true);
  assert.equal((await call('social_apply_image_publish')).ok,true);
  assert.equal((await call('social_ingest_image')).ok,false);
  scope='social:read social:media:ingest';
  assert.equal((await call('social_ingest_image')).ok,true);
  assert.equal((await call('social_apply_publish')).ok,false);
  assert.equal((await call('social_apply_image_publish')).ok,false);
  scope='social:read social:draft social:apply social:media:ingest';
  for(const name of ['social_create_draft','social_preview_post','social_apply_publish','social_get_receipt','social_ingest_image','social_create_image_draft','social_preview_image_post','social_get_image_receipt','social_apply_image_publish','social_get_image_execution_receipt'])assert.equal((await call(name)).ok,true);
  assert.equal((await call('unknown')).ok,false);
  for(const invalid of ['social:read social:apply','social:read  social:draft','social:read social:read','social:read unknown']){scope=invalid;assert.equal((await call('social_get_receipt')).ok,false);}
  const callback='https://chatgpt.com/connector/oauth/fixture';
  const q=new URLSearchParams({resource,client_id:clientId,response_type:'code',redirect_uri:callback,state:'fixture',scope:'social:read social:draft social:apply social:media:ingest',code_challenge:'a'.repeat(43),code_challenge_method:'S256'});
  assert.equal(selectRoute('GET',authorizationPath+'?'+q,callback,'multimedia')?.target,'issuer');
  assert.equal(selectRoute('GET',authorizationPath+'?'+q,callback,'publication'),null);
  assert.ok(authorizationMetadata('multimedia').scopes_supported.includes('social:media:ingest'));
});
