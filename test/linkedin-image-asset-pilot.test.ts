// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Explicit closed test transport; no network, production enrollment or posts.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,mkdir,chmod,readFile,readdir,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { saveOwnerEnrollment } from '../src/providers/linkedin-vault.ts';
import { linkedInScopes } from '../src/providers/linkedin-identity.ts';
import { ASSET_PILOT_FIXTURE_SHA256,prepareLinkedInAssetPilotCandidate,runLinkedInAssetPilotCandidate } from '../src/providers/linkedin-image-asset-pilot.ts';
import { inspectAssetPilotJournal } from '../src/storage/image-asset-pilot-journal.ts';
const start=1700000000000,expiresAt=start+120000;
const credentials={clientId:'fixture-app',clientSecret:'fixture-secret',accessToken:'fixture-token'};
const member={subject:'fixture-member',displayName:'Fixture Owner',expiresAt:start/1000+3600,scopes:linkedInScopes};
const claims={active:true,auth_type:'3L',client_id:credentials.clientId,expires_at:member.expiresAt,scope:linkedInScopes.join(',')};
const image='urn:li:image:CI_TRANSPORT_1';
const url='https://www.linkedin.com/dms-uploads/CI_TRANSPORT_1/uploaded-image/0?sync=0&ut=synthetic-fixture';
const introspection='https://www.linkedin.com/oauth/v2/introspectToken',userinfo='https://api.linkedin.com/v2/userinfo';
const initialize='https://api.linkedin.com/rest/images?action=initializeUpload';
type Scenario='success'|'register-denied'|'register-timeout'|'oversized'|'bad-json'|'bad-destination'|'late-registration'|'revoked-before-upload'|'upload-timeout'|'upload-denied'|'upload-202';
async function fixture(fn:(root:string,dir:string)=>Promise<void>){
  const root=await mkdtemp(join(tmpdir(),'smm-asset-transport-'));
  try{
    await chmod(root,0o700);
    await mkdir(join(root,'.smm-linkedin-image-pilot'),{mode:0o700});
    await saveOwnerEnrollment(join(root,'.smm-linkedin-personal'),credentials,member);
    await fn(root,join(root,'.smm-linkedin-image-pilot','image-asset-pilot'));
  }finally{await rm(root,{recursive:true,force:true});}
}
function fake(dir:string,scenario:Scenario){
  let now=start,checks=0;
  const calls:string[]=[];
  const send:typeof fetch=async(u,init)=>{
    assert.equal(typeof u,'string');
    assert.equal(init?.redirect,'error');
    assert.equal(init?.cache,'no-store');
    assert.ok(init?.signal instanceof AbortSignal);
    const h=new Headers(init?.headers);
    if(u===introspection){
      calls.push('introspect');checks++;
      assert.equal(init?.method,'POST');
      const body=new URLSearchParams(String(init?.body));
      assert.equal(body.get('client_secret'),credentials.clientSecret);
      assert.equal(body.get('token'),credentials.accessToken);
      return Response.json(scenario==='revoked-before-upload'&&checks===2?{...claims,active:false}:claims);
    }
    assert.equal(h.get('authorization'),'Bearer '+credentials.accessToken);
    if(u===userinfo){
      calls.push('userinfo');assert.equal(init?.method,'GET');
      return Response.json({sub:member.subject,name:member.displayName});
    }
    if(u===initialize){
      calls.push('initialize');assert.equal(init?.method,'POST');
      assert.equal(h.get('linkedin-version'),'202610');
      assert.equal(h.get('x-restli-protocol-version'),'2.0.0');
      assert.deepEqual(JSON.parse(String(init?.body)),{initializeUploadRequest:{owner:'urn:li:person:'+member.subject}});
      assert.equal((await inspectAssetPilotJournal(dir)).stage,'initializing');
      if(scenario==='register-denied')return new Response(null,{status:403});
      if(scenario==='register-timeout')throw Error('fixture timeout');
      if(scenario==='oversized')return Response.json({padding:'x'.repeat(32769)});
      if(scenario==='bad-json')return new Response('{',{headers:{'content-type':'application/json'}});
      if(scenario==='late-registration')now=expiresAt;
      return Response.json({value:{image,uploadUrl:scenario==='bad-destination'?'https://evil.example/':url,uploadUrlExpiresAt:expiresAt+1000}});
    }
    if(u===url){
      calls.push('upload');assert.equal(init?.method,'PUT');
      assert.equal(h.get('content-type'),'image/png');
      assert.ok(init?.body instanceof Uint8Array);
      assert.equal(init.body.byteLength,838);
      assert.equal(createHash('sha256').update(init.body).digest('hex'),ASSET_PILOT_FIXTURE_SHA256);
      const r=await inspectAssetPilotJournal(dir);assert.equal(r.stage,'uploading');assert.equal(r.image,image);
      if(scenario==='upload-timeout')throw Error('fixture timeout');
      return new Response(null,{status:scenario==='upload-denied'?403:scenario==='upload-202'?202:201});
    }
    throw Error('unexpected network endpoint');
  };
  return {send,calls,clock:()=>now};
}
test('owner-local asset transport candidate binds fixed fixture, existing grant and durable stages',async()=>fixture(async(root,dir)=>{
  const t=fake(dir,'success'),b=await prepareLinkedInAssetPilotCandidate(root,expiresAt,t.clock);
  assert.equal(b.imageSha256,ASSET_PILOT_FIXTURE_SHA256);assert.deepEqual(t.calls,[]);
  const input={root,expiresAt,confirmedHash:b.hash};
  const r=await runLinkedInAssetPilotCandidate(input,t.send,t.clock);
  assert.deepEqual(t.calls,['introspect','userinfo','initialize','introspect','userinfo','upload']);
  assert.equal(r.state,'uploaded-unverified');assert.equal(r.image,image);
  assert.equal(r.journalConfirmed,true);assert.equal(r.readinessVerified,false);
  assert.equal(r.publicationEnabled,false);assert.equal(r.reconciliationRequired,true);
  assert.equal(r.retryAllowed,false);
  for(const name of await readdir(dir)){
    const value=await readFile(join(dir,name),'utf8');
    for(const secret of [...Object.values(credentials),url,member.displayName])
      assert.ok(!value.includes(secret));
  }
  await assert.rejects(runLinkedInAssetPilotCandidate(input,t.send,t.clock));
  assert.equal(t.calls.length,6);
}));
test('asset transport candidate stops on failed registration, unsafe capability, revoked grant or uncertain upload',async()=>{
  const cases=[
    ['register-denied','failed',null,3],['register-timeout','unknown',null,3],
    ['oversized','unknown',null,3],['bad-json','unknown',null,3],
    ['bad-destination','unknown',image,3],['late-registration','unknown',image,3],
    ['revoked-before-upload','unknown',image,4],['upload-timeout','unknown',image,6],
    ['upload-denied','failed',image,6],['upload-202','unknown',image,6]
  ] as const;
  for(const [scenario,state,id,count] of cases)await fixture(async(root,dir)=>{
    const t=fake(dir,scenario),b=await prepareLinkedInAssetPilotCandidate(root,expiresAt,t.clock);
    const r=await runLinkedInAssetPilotCandidate({root,expiresAt,confirmedHash:b.hash},t.send,t.clock);
    assert.equal(r.state,state,scenario);assert.equal(r.image,id,scenario);
    assert.equal(r.journalConfirmed,true,scenario);assert.equal(t.calls.length,count,scenario);
    assert.equal(r.publicationEnabled,false);assert.equal(r.readinessVerified,false);assert.equal(r.retryAllowed,false);
    assert.equal((await inspectAssetPilotJournal(dir)).image,id,scenario);
    if(count<6)assert.ok(!t.calls.includes('upload'));
  });
});
test('wrong confirmation, expiry and competing owner candidates cannot start a second request chain',async()=>fixture(async(root,dir)=>{
  const t=fake(dir,'success'),b=await prepareLinkedInAssetPilotCandidate(root,expiresAt,t.clock);
  await assert.rejects(runLinkedInAssetPilotCandidate({root,expiresAt,confirmedHash:'f'.repeat(64)},t.send,t.clock));
  await assert.rejects(runLinkedInAssetPilotCandidate({root,expiresAt,confirmedHash:b.hash},t.send,()=>expiresAt));
  assert.deepEqual(t.calls,[]);
  const input={root,expiresAt,confirmedHash:b.hash};
  const outcomes=await Promise.allSettled([runLinkedInAssetPilotCandidate(input,t.send,t.clock),runLinkedInAssetPilotCandidate(input,t.send,t.clock)]);
  assert.equal(outcomes.filter(x=>x.status==='fulfilled').length,1);
  assert.equal(t.calls.filter(x=>x==='initialize').length,1);
  assert.equal(t.calls.filter(x=>x==='upload').length,1);
}));
