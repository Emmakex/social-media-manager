// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseUnifiedImageConfig,IMAGE_UNIFIED_ISSUER,IMAGE_UNIFIED_CLIENT } from '../src/runtime/image-unified-config.ts';
import { IMAGE_UNIFIED_RESOURCE } from '../src/runtime/image-unified-routing.ts';
import { IMAGE_DB_ROLES,IMAGE_UNIFIED_DB,assertImageDbAuthority,type ImageDbKey } from '../src/storage/image-unified-mongo.ts';
const config={mode:'multimedia',resource:IMAGE_UNIFIED_RESOURCE,issuer:IMAGE_UNIFIED_ISSUER,clientId:IMAGE_UNIFIED_CLIENT,
  callback:'https://chatgpt.com/connector/oauth/synthetic-fixture',subject:'12345678-1234-4234-8234-123456789abc',resourceSecret:'a'.repeat(64),
  database:{drafts:'b'.repeat(64),reviews:'c'.repeat(64),grants:'d'.repeat(64),execution:'e'.repeat(64)},
  reviewVerifier:{salt:'f'.repeat(64),digest:'1'.repeat(128)},executionVerifier:{salt:'2'.repeat(64),digest:'3'.repeat(128)}};
test('fixed configuration rejects foreign resource, wildcard callback and shared credentials',()=>{
  assert.equal(parseUnifiedImageConfig(config).resource,IMAGE_UNIFIED_RESOURCE);
  for(const x of [{resource:'https://social.kairoseth.com/mcp'},{issuer:'https://other.example.test/realms/smm'},{clientId:'other'},
    {callback:'https://chatgpt.com/connector/oauth/*'},{database:{...config.database,execution:config.database.grants}},
    {resourceSecret:config.database.execution},{executionVerifier:config.reviewVerifier},{extra:true}])assert.throws(()=>parseUnifiedImageConfig({...config,...x}));
});
test('runtime verifies exact collection authority, denies privilege escalation or mixed roles',()=>{
  for(const key of Object.keys(IMAGE_DB_ROLES) as ImageDbKey[]){
    const r=IMAGE_DB_ROLES[key],authInfo={authenticatedUsers:[{user:r.user,db:IMAGE_UNIFIED_DB}],authenticatedUserRoles:[{role:r.role,db:IMAGE_UNIFIED_DB}],
      authenticatedUserPrivileges:[{resource:{db:IMAGE_UNIFIED_DB,collection:r.collection},actions:[...r.actions]}]};
    assert.doesNotThrow(()=>assertImageDbAuthority({authInfo},key));
    assert.throws(()=>assertImageDbAuthority({authInfo:{...authInfo,authenticatedUserRoles:[...authInfo.authenticatedUserRoles,{role:'root',db:'admin'}]}},key));
    for(const action of ['remove','createIndex','dropCollection'])assert.throws(()=>assertImageDbAuthority({authInfo:{...authInfo,
      authenticatedUserPrivileges:[{...authInfo.authenticatedUserPrivileges[0],actions:[...r.actions,action]}]}},key));
    assert.throws(()=>assertImageDbAuthority({authInfo:{...authInfo,authenticatedUserPrivileges:[{resource:{db:IMAGE_UNIFIED_DB,collection:''},actions:[...r.actions]}]}},key));
  }
});
