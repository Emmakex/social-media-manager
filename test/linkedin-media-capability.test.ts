// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,readFile,rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { saveOwnerEnrollment } from '../src/providers/linkedin-vault.ts';
import { linkedInScopes } from '../src/providers/linkedin-identity.ts';
import { inspectLinkedInMediaCapability } from '../src/providers/linkedin-media-capability.ts';

const now=1700000000000;
const clock=()=>now;
const credentials={clientId:'private-fixture-app',clientSecret:'private-fixture-secret',accessToken:'private-fixture-token'};
const member={subject:'private-fixture-subject',displayName:'Private Fixture Owner',expiresAt:now/1000+3600,scopes:linkedInScopes};
async function fixture(fn:(vault:string)=>Promise<void>){
  const dir=await mkdtemp(join(tmpdir(),'smm-capability-'));
  const vault=join(dir,'account');
  try{
    await saveOwnerEnrollment(vault,credentials,member);
    const key=await readFile(join(vault,'vault.key')),cipher=await readFile(join(vault,'account.enc.json'));
    await fn(vault);
    assert.deepEqual(await readFile(join(vault,'vault.key')),key);
    assert.deepEqual(await readFile(join(vault,'account.enc.json')),cipher);
  }finally{await rm(dir,{recursive:true,force:true});}
}
function assertPrivateReport(report:unknown,vault:string){
  const s=JSON.stringify(report);
  for(const secret of [...Object.values(credentials),member.subject,member.displayName,vault])
    assert.ok(!s.includes(secret));
}
test('local capability inventory does not contact provider or claim current entitlement',async()=>fixture(async vault=>{
  const r=await inspectLinkedInMediaCapability(vault,'local-only',async()=>{throw Error('unexpected network');},clock);
  assert.equal(r.identity,'stored-not-reverified');
  assert.equal(r.scopeEvidence,'local-enrollment');
  assert.equal(r.selectedApiFamily,null);
  assert.equal(r.versionedImageWriteEntitlement,'unverified');
  assert.equal(r.versionedImageRead,'not-authorized-by-documented-enrolled-scopes');
  assert.equal(r.imageReadinessEstablished,false);assert.equal(r.publicationEnabled,false);
  assertPrivateReport(r,vault);
}));
test('verified inventory only performs introspection and UserInfo, with no product or publication inference',async()=>fixture(async vault=>{
  let count=0;
  const send:typeof fetch=async(url,init)=>{
    count++;
    assert.equal(init?.redirect,'error');
    if(count===1){
      assert.equal(url,'https://www.linkedin.com/oauth/v2/introspectToken');assert.equal(init?.method,'POST');
      return Response.json({active:true,auth_type:'3L',client_id:credentials.clientId,expires_at:member.expiresAt,scope:linkedInScopes.join(',')});
    }
    assert.equal(count,2);assert.equal(url,'https://api.linkedin.com/v2/userinfo');assert.equal(init?.method,'GET');
    return Response.json({sub:member.subject,name:member.displayName});
  };
  const r=await inspectLinkedInMediaCapability(vault,'verify-read-only',send,clock);
  assert.equal(count,2);assert.equal(r.identity,'reverified');assert.equal(r.scopeEvidence,'provider-introspection');
  assert.equal(r.developerPortalProducts,'operator-review-required');
  assert.equal(r.legacyImageWriteEntitlement,'unverified');assert.equal(r.legacyAccessibilityAlt,'unverified');
  assert.equal(r.versionedPostEntitlement,'unverified');
  assert.equal(r.selectedApiFamily,null);assert.equal(r.publicationEnabled,false);
  assertPrivateReport(r,vault);
}));
test('inactive or broadened token never yields capability report or reads UserInfo',async()=>fixture(async vault=>{
  for(const patch of [{active:false},{scope:linkedInScopes.join(',')+',rw_ads'}]){
    let count=0;
    await assert.rejects(inspectLinkedInMediaCapability(vault,'verify-read-only',async()=>{
      count++;
      return Response.json({active:true,auth_type:'3L',client_id:credentials.clientId,expires_at:member.expiresAt,
        scope:linkedInScopes.join(','),...patch});
    },clock));
    assert.equal(count,1);
  }
}));
