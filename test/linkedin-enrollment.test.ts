// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,stat,readFile,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { verifyLinkedInMember,linkedInScopes } from '../src/providers/linkedin-identity.ts';
import { sealCredential,unsealCredential,saveOwnerEnrollment } from '../src/providers/linkedin-vault.ts';
const c={clientId:'synthetic-app',clientSecret:'synthetic-secret',accessToken:'synthetic-token'};
const now=1700000000000;
const claims={active:true,client_id:c.clientId,auth_type:'3L',expires_at:now/1000+3600,scope:linkedInScopes.join(',')};
const member={subject:'synthetic-member',displayName:'Synthetic Owner',expiresAt:claims.expires_at,scopes:linkedInScopes};
test('LinkedIn enrollment uses only fixed official read endpoints with matching credentials and permissions',async()=>{
  let calls=0;
  const send:typeof fetch=async(url,init)=>{
    calls++;assert.equal(init?.redirect,'error');
    if(calls===1){assert.equal(url,'https://www.linkedin.com/oauth/v2/introspectToken');assert.equal(init?.method,'POST');
      const p=new URLSearchParams(String(init?.body));assert.equal(p.get('client_secret'),c.clientSecret);assert.equal(p.get('token'),c.accessToken);return Response.json(claims);}
    assert.equal(url,'https://api.linkedin.com/v2/userinfo');assert.equal(init?.method,'GET');
    assert.equal(new Headers(init?.headers).get('authorization'),'Bearer '+c.accessToken);
    return Response.json({sub:member.subject,name:member.displayName,email:'ignored@example.invalid'});
  };
  assert.deepEqual(await verifyLinkedInMember(c,send,()=>now),member);assert.equal(calls,2);
});
test('inactive, wrong app, wrong grant, expired and broader tokens are blocked before UserInfo',async()=>{
  for(const patch of [{active:false},{client_id:'other'},{auth_type:'2L'},{expires_at:now/1000},{scope:'openid,profile'},{scope:claims.scope+',email'},{auth_type:undefined}]){
    let calls=0;await assert.rejects(verifyLinkedInMember(c,async()=>{calls++;return Response.json({...claims,...patch});},()=>now));
    assert.equal(calls,1);
  }
});
test('invalid identity and non-JSON or oversized provider responses fail closed',async()=>{
  for(const response of [()=>Response.json({sub:'x',name:'bad\u001b'}),()=>new Response('bad'),()=>Response.json({sub:'a'.repeat(70000)})]){
    let calls=0;await assert.rejects(verifyLinkedInMember(c,async()=>++calls===1?Response.json(claims):response(),()=>now));
  }
});
test('credential envelope authenticates encrypted contents and rejects tampering',()=>{
  const key=randomBytes(32),v=sealCredential(c,key);
  assert.deepEqual(unsealCredential(v,key),c);
  assert.throws(()=>unsealCredential(v,randomBytes(32)));
  assert.throws(()=>unsealCredential({...v,tag:Buffer.alloc(16).toString('base64')},key));
  assert.ok(!JSON.stringify(v).includes(c.accessToken));
});
test('owner-local storage is private, encrypted and refuses replacement',async()=>{
  const root=await mkdtemp(join(tmpdir(),'smm-linkedin-'));
  const dir=join(root,'account');
  try{
    await saveOwnerEnrollment(dir,c,member);
    assert.equal((await stat(dir)).mode&0o777,0o700);
    for(const name of ['vault.key','account.enc.json'])assert.equal((await stat(join(dir,name))).mode&0o777,0o600);
    const original=await readFile(join(dir,'account.enc.json'),'utf8');
    assert.ok(!original.includes(c.clientSecret));assert.ok(!original.includes(c.accessToken));
    const data=unsealCredential(JSON.parse(original),await readFile(join(dir,'vault.key'))) as Record<string,unknown>;
    assert.equal(data.subject,member.subject);assert.equal(data.publicationEnabled,false);
    await assert.rejects(saveOwnerEnrollment(dir,c,member));
    assert.equal(await readFile(join(dir,'account.enc.json'),'utf8'),original);
  }finally{await rm(root,{recursive:true,force:true});}
});
