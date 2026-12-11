// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createImageUnifiedOAuthPolicy } from '../src/auth/image-unified-oauth.ts';
const now=1700000000000,resource='https://unified.example.test/mcp',issuer='https://issuer.example.test/realms/unified',clientId='unified-fixture';
test('unified resource gates each media, draft and execution operation independently',async()=>{
  let scopes='social:read',aud=resource,client=clientId,enabled=true;
  const policy=createImageUnifiedOAuthPolicy({resource,issuer,clientId},{now:()=>now,
    introspect:async()=>({active:true,iss:issuer,aud,client_id:client,sub:'fixture',exp:now/1000+3600,scope:scopes}),
    resolveBinding:async()=>({actorId:'smm-owner',workspaceId:'smm-owner-workspace',enabled})});
  const call=(tool:string)=>policy.authorize('Bearer fixture',tool);
  const ingest='social_ingest_image',draft='social_create_image_draft',apply='social_apply_image_publish',receipt='social_get_image_execution_receipt';
  for(const [scope,allowed] of [['social:read',[receipt]],['social:read social:media:ingest',[receipt,ingest]],
    ['social:read social:draft',[receipt,draft]],['social:read social:draft social:apply',[receipt,draft,apply]],
    ['social:read social:draft social:apply social:media:ingest',[receipt,ingest,draft,apply]]] as const){
    scopes=scope;
    for(const tool of [ingest,draft,apply,receipt])assert.equal((await call(tool)).ok,(allowed as readonly string[]).includes(tool));
  }
  assert.equal((await call('social_apply_publish')).ok,false);
  for(const invalid of ['social:read social:apply','social:read social:read','social:read  social:draft','social:read unknown']){
    scopes=invalid;assert.equal((await call(receipt)).ok,false);
  }
  scopes='social:read social:draft social:apply social:media:ingest';
  aud='https://other.example.test/mcp';assert.equal((await call(apply)).ok,false);aud=resource;
  client='other';assert.equal((await call(apply)).ok,false);client=clientId;
  enabled=false;assert.equal((await call(receipt)).ok,false);
});
