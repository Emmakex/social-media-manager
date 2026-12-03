// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,rm,chmod,readFile,writeFile,symlink,unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { saveOwnerEnrollment } from '../src/providers/linkedin-vault.ts';
import { readOwnerEnrollment,reverifyOwnerEnrollment } from '../src/providers/linkedin-enrollment-reader.ts';
import { createLinkedInTextAdapter } from '../src/providers/linkedin-text.ts';
import { linkedInScopes } from '../src/providers/linkedin-identity.ts';
const now=1700000000000;
const c={clientId:'synthetic-app',clientSecret:'synthetic-secret',accessToken:'synthetic-token'};
const m={subject:'synthetic-member',displayName:'Synthetic Owner',scopes:linkedInScopes,expiresAt:now/1000+3600};
const claims={active:true,client_id:c.clientId,auth_type:'3L',expires_at:m.expiresAt,scope:linkedInScopes.join(',')};
async function fixture(fn:(dir:string,accountId:string)=>Promise<void>){
  const root=await mkdtemp(join(tmpdir(),'smm-linkedin-text-'));const dir=join(root,'account');
  try{await saveOwnerEnrollment(dir,c,m);const e=await readOwnerEnrollment(dir,()=>now);await fn(dir,e.accountId);}
  finally{await rm(root,{recursive:true,force:true});}
}
const snapshot=(accountId:string)=>({workspaceId:'smm-owner-workspace',accountId,text:'Synthetic text only.',visibility:'PUBLIC' as const,expiresAt:now+60000});
function mock(result:()=>Response|Promise<Response>,subject=m.subject){
  let reads=0,writes=0;
  const send:typeof fetch=async(url,init)=>{
    assert.equal(init?.redirect,'error');
    if(url==='https://www.linkedin.com/oauth/v2/introspectToken'){reads++;return Response.json(claims);}
    if(url==='https://api.linkedin.com/v2/userinfo'){reads++;return Response.json({sub:subject,name:m.displayName});}
    writes++;assert.equal(url,'https://api.linkedin.com/v2/ugcPosts');assert.equal(init?.method,'POST');
    const h=new Headers(init?.headers);assert.equal(h.get('authorization'),'Bearer '+c.accessToken);
    assert.equal(h.get('x-restli-protocol-version'),'2.0.0');
    assert.deepEqual(JSON.parse(String(init?.body)),{author:'urn:li:person:'+m.subject,lifecycleState:'PUBLISHED',
      specificContent:{'com.linkedin.ugc.ShareContent':{shareCommentary:{text:'Synthetic text only.'},shareMediaCategory:'NONE'}},
      visibility:{'com.linkedin.ugc.MemberNetworkVisibility':'PUBLIC'}});
    return result();
  };
  return {send,counts:()=>({reads,writes})};
}
test('vault reads only exact private files; expired or tampered storage fails closed',async()=>fixture(async(dir,id)=>{
  assert.match(id,/^linkedin-personal:[a-f0-9]{64}$/);
  await assert.rejects(readOwnerEnrollment(dir,()=>m.expiresAt*1000));
  const file=join(dir,'account.enc.json');await chmod(file,0o644);await assert.rejects(readOwnerEnrollment(dir,()=>now));await chmod(file,0o600);
  const raw=await readFile(file,'utf8');const v=JSON.parse(raw);v.tag=Buffer.alloc(16).toString('base64');
  await writeFile(file,JSON.stringify(v));await assert.rejects(readOwnerEnrollment(dir,()=>now));
  await writeFile(file,raw);await unlink(file);await symlink(join(dir,'vault.key'),file);
  await assert.rejects(readOwnerEnrollment(dir,()=>now));
}));
test('verified account binds application and member; changed subject fails before posting',async()=>fixture(async(dir,id)=>{
  const p=mock(()=>Response.json({}),'other-member');
  await assert.rejects(reverifyOwnerEnrollment(dir,p.send,()=>now));
  const a=createLinkedInTextAdapter(dir,p.send,()=>now);
  assert.deepEqual(await a.submit(snapshot(id)),{state:'failed'});
  assert.equal(p.counts().writes,0);
}));
test('text transport submits one exact request and records only a valid provider receipt',async()=>fixture(async(dir,id)=>{
  const p=mock(()=>new Response(null,{status:201,headers:{'x-restli-id':'urn:li:ugcPost:123456'}}));
  const a=createLinkedInTextAdapter(dir,p.send,()=>now);
  assert.deepEqual(await a.submit(snapshot(id)),{state:'accepted',providerId:'urn:li:ugcPost:123456'});
  assert.deepEqual(p.counts(),{reads:2,writes:1});
}));
test('wrong workspace, expired plan and mismatched account cannot publish',async()=>fixture(async(dir,id)=>{
  const p=mock(()=>new Response(null,{status:201}));const a=createLinkedInTextAdapter(dir,p.send,()=>now);
  for(const s of [{...snapshot(id),workspaceId:'other'},{...snapshot(id),expiresAt:now},{...snapshot(id),accountId:'other'}]){
    assert.deepEqual(await a.submit(s),{state:'failed'});
  }
  assert.equal(p.counts().writes,0);
}));
test('ambiguous or rejected provider outcomes never cause retry or fabricated receipt',async()=>fixture(async(dir,id)=>{
  for(const [status,state,receipt] of [[201,'unknown',''],[201,'unknown','wrong-id'],[403,'failed',''],[409,'unknown',''],[429,'unknown',''],[503,'unknown','']] as const){
    const p=mock(()=>new Response(null,{status,headers:{'x-restli-id':receipt}}));
    assert.deepEqual(await createLinkedInTextAdapter(dir,p.send,()=>now).submit(snapshot(id)),{state});
    assert.equal(p.counts().writes,1);
  }
  const p=mock(()=>{throw Error('synthetic timeout');});
  assert.deepEqual(await createLinkedInTextAdapter(dir,p.send,()=>now).submit(snapshot(id)),{state:'unknown'});
  assert.equal(p.counts().writes,1);
}));
