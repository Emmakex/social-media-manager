// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,chmod,writeFile,rm,unlink,symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createImageExecutionOAuthPolicy } from '../src/auth/image-execution-oauth.ts';
import { parseImageExecutionGate,readImageExecutionEpoch,IMAGE_EXECUTION_GATE } from '../src/runtime/image-execution-gate.ts';
import { OwnerImageExecutionWeb } from '../src/runtime/owner-image-execution-web.ts';
import { OwnerSessions } from '../src/runtime/owner-session.ts';
import { IMAGE_REVIEW_HEADERS } from '../src/runtime/owner-image-review.ts';
const now=1700000000000,epoch='a'.repeat(64),resource='https://execution.example.test/mcp',issuer='https://issuer.example.test/realms/execution',clientId='image-execution-fixture';
test('execution resource checks exact client, owner, audience and scopes, rejects text and ingest tools',async()=>{
  let raw:Record<string,unknown>={active:true,iss:issuer,aud:resource,sub:'fixture',exp:now/1000+3600,client_id:clientId,scope:'social:read social:draft social:apply'};
  let enabled=true;
  const p=createImageExecutionOAuthPolicy({resource,issuer,clientId},{now:()=>now,introspect:async()=>raw,
    resolveBinding:async()=>({actorId:'smm-owner',workspaceId:'smm-owner-workspace',enabled})});
  const apply=()=>p.authorize('Bearer fixture','social_apply_image_publish');
  assert.equal((await apply()).ok,true);
  assert.equal((await p.authorize('Bearer fixture','social_get_image_execution_receipt')).ok,true);
  for(const name of ['social_apply_publish','social_ingest_image','social_create_image_draft'])assert.equal((await p.authorize('Bearer fixture',name)).ok,false);
  const original=raw;
  for(const extra of [{aud:'https://other.example.test/mcp'},{client_id:'other'},{azp:'other'},{iss:'https://other.example.test'},{active:false},
    {scope:'social:read social:apply'},{scope:'social:read  social:draft social:apply'},{scope:'social:read social:read social:draft social:apply'},
    {scope:'social:read social:draft social:apply social:media:ingest'}]){
    raw={...original,...extra};assert.equal((await apply()).ok,false);
  }
  raw={...original,scope:'social:read'};assert.equal((await apply()).ok,false);
  assert.equal((await p.authorize('Bearer fixture','social_get_image_execution_receipt')).ok,true);
  raw=original;enabled=false;assert.equal((await apply()).ok,false);
});
test('operator epoch absent, expired, malformed, symlink or nonprivate gate fails closed',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'smm-execution-gate-')),path=join(dir,IMAGE_EXECUTION_GATE);
  try{
    await chmod(dir,0o700);
    const gate={mode:'image-execution',enabled:true,epoch,expiresAt:now+60000,version:'202610'};
    const read=()=>readImageExecutionEpoch(dir,()=>now);
    assert.equal(await read(),null);assert.equal(parseImageExecutionGate(gate,now).epoch,epoch);
    await writeFile(path,JSON.stringify(gate)+'\n',{mode:0o600});assert.equal(await read(),epoch);
    await chmod(path,0o644);assert.equal(await read(),null);await chmod(path,0o600);
    await writeFile(path,JSON.stringify({...gate,expiresAt:now}));assert.equal(await read(),null);
    await writeFile(path,JSON.stringify(gate).replace('{','{"enabled":true,'));assert.equal(await read(),null);
    await unlink(path);await writeFile(join(dir,'other'),JSON.stringify(gate),{mode:0o600});
    await symlink(join(dir,'other'),path);assert.equal(await read(),null);
  }finally{await rm(dir,{recursive:true,force:true});}
});
test('execution browser route is separate from review; only same-origin explicit consent reaches authority',async()=>{
  const password='b'.repeat(64),sessions=new OwnerSessions(async p=>p===password,()=>now);
  const draftId='12345678-1234-4234-8234-123456789abc',planId='22345678-1234-4234-8234-123456789abc',hash='c'.repeat(64),csrf='d'.repeat(64);
  let grants=0;
  const web=new OwnerImageExecutionWeb(sessions,{
    async review(){return {status:200,headers:IMAGE_REVIEW_HEADERS,body:'exact execution review'};},
    async authorize(c,t,q,challenge,confirm){
      assert.equal(c.channel,'owner-ui');assert.ok(sessions.authenticated(t));assert.deepEqual(q,{draftId,planId,hash});
      assert.equal(challenge,csrf);assert.equal(confirm,'publish');grants++;
      return {draftId,planId,state:'authorized',expiresAt:now+60000,publicationPerformed:false};
    }
  });
  const origin='https://social.kairoseth.com',ids={draftId,planId},query=new URLSearchParams(ids).toString();
  const post=(url:string,fields:Record<string,string>,cookie?:string,requestOrigin=origin)=>web.handle({method:'POST',url,origin:requestOrigin,cookie,
    contentType:'application/x-www-form-urlencoded',body:new URLSearchParams(fields).toString()});
  const review='/owner/image/execution-review?'+query;
  assert.equal((await web.handle({method:'GET',url:review})).status,200);
  assert.equal((await web.handle({method:'GET',url:'/owner/image/review?'+query})).status,403);
  const login=await post('/owner/image/execution-login',{...ids,password});assert.equal(login.status,303);
  const cookie=login.headers['set-cookie'].split(';')[0];assert.ok(cookie.startsWith('__Host-smm-image-execution-owner='));
  const consent={...ids,hash,csrf,confirm:'publish'};
  assert.equal((await post('/owner/image/authorize-execution',consent,cookie,'https://evil.example')).status,403);
  assert.equal((await post('/owner/image/approve',consent,cookie)).status,403);
  assert.equal((await post('/owner/image/authorize-execution',{...consent,confirm:'yes'},cookie)).status,403);
  assert.equal((await post('/owner/image/authorize-execution',consent)).status,403);
  assert.equal(grants,0);assert.equal((await web.handle({method:'GET',url:review,cookie})).body,'exact execution review');
  const accepted=await post('/owner/image/authorize-execution',consent,cookie);assert.equal(accepted.status,200);assert.equal(grants,1);
  assert.ok(accepted.body.includes('no ha publicado nada'));
  assert.equal((await post('/owner/image/authorize-execution',consent,cookie)).status,403);assert.equal(grants,1);
});
