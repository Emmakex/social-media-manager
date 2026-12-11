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
import { inspectAssetPilotJournal,claimAssetPilot } from '../src/storage/image-asset-pilot-journal.ts';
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
    const expected={
      'register-denied':'REGISTRATION_REJECTED','register-timeout':'REGISTRATION_REQUEST',
      oversized:'REGISTRATION_RESPONSE','bad-json':'REGISTRATION_RESPONSE',
      'bad-destination':'CAPABILITY_ORIGIN_DENIED','late-registration':'POST_REGISTER_TIME',
      'revoked-before-upload':'SECOND_IDENTITY','upload-timeout':'UPLOAD_REQUEST',
      'upload-denied':'UPLOAD_REJECTED','upload-202':'UPLOAD_UNCONFIRMED'
    } as const;
    assert.equal(r.diagnostic,expected[scenario],scenario);
    for(const secret of [...Object.values(credentials),url,image])
      assert.ok(!r.diagnostic.includes(secret));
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


test('closed HTTPS policy composes with the owner pilot and consumes one exact sequence',async()=>fixture(async(root,dir)=>{
  const t=fake(dir,'success'),b=await prepareLinkedInAssetPilotCandidate(root,expiresAt,t.clock);
  const {createAssetPilotRequestPolicy}=await import('../src/providers/linkedin-image-asset-https.ts');
  const wire:string[]=[];
  const send=createAssetPilotRequestPolicy(async r=>{
    wire.push(r.method+' '+r.url);
    const v=await t.send(r.url,{method:r.method,headers:r.headers,
      body:r.method==='GET'?undefined:r.method==='PUT'?new Uint8Array(r.body):r.body.toString('utf8'),
      redirect:'error',cache:'no-store',signal:r.signal});
    return {status:v.status,contentType:v.headers.get('content-type'),body:Buffer.from(await v.arrayBuffer())};
  },t.clock);
  const receipt=await runLinkedInAssetPilotCandidate({root,expiresAt,confirmedHash:b.hash},send,t.clock);
  assert.equal(receipt.state,'uploaded-unverified');
  assert.equal(receipt.journalConfirmed,true);
  assert.equal(wire.length,6);
  assert.deepEqual(t.calls,['introspect','userinfo','initialize','introspect','userinfo','upload']);
  await assert.rejects(send(url,{method:'PUT',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(1000)}));
  assert.equal(wire.length,6);
}));
test('closed HTTPS policy refuses unexpected endpoint, redirects and retries before exchange',async()=>{
  const {createAssetPilotRequestPolicy}=await import('../src/providers/linkedin-image-asset-https.ts');
  const first={method:'POST',redirect:'error' as const,cache:'no-store' as const,signal:AbortSignal.timeout(1000),
    headers:{accept:'application/json','content-type':'application/x-www-form-urlencoded'},
    body:new URLSearchParams({client_id:'fixture-app',client_secret:'fixture-secret',token:'fixture-token'}).toString()};
  for(const [u,init] of [
    ['https://api.linkedin.com/rest/posts',first],
    [introspection,{...first,redirect:'follow' as const}],
    [introspection,{...first,headers:{...first.headers,cookie:'private'}}],
    [introspection,{...first,body:first.body+'&token=other'}]
  ] as const){
    let calls=0;
    const send=createAssetPilotRequestPolicy(async()=>{calls++;throw Error('must not exchange');});
    await assert.rejects(send(u,init));await assert.rejects(send(introspection,first));
    assert.equal(calls,0);
  }
  for(const status of [302,429,503]){
    let calls=0;
    const send=createAssetPilotRequestPolicy(async()=>{calls++;return {status,contentType:null,body:Buffer.alloc(0)};});
    assert.equal((await send(introspection,first)).status,status);
    await assert.rejects(send(introspection,first));
    assert.equal(calls,1);
  }
  let calls=0;
  const send=createAssetPilotRequestPolicy(async()=>{calls++;throw Error('synthetic socket loss');});
  await assert.rejects(send(introspection,first));await assert.rejects(send(introspection,first));
  assert.equal(calls,1);
});

test('interactive confirmation binds source, runtime and fresh owner plan before any transport',async()=>fixture(async(root,dir)=>{
  const {runConfirmedOwnerAssetPilot}=await import('../src/service/image-asset-pilot-confirmation.ts');
  const t=fake(dir,'success'),pins={root,sourceCommit:'a'.repeat(40),runtimeSha256:'b'.repeat(64)};
  let factories=0;
  const make=()=>{factories++;return t.send;};
  await assert.rejects(runConfirmedOwnerAssetPilot(pins,async()=>'',make,t.clock));
  let expiredClock=start;
  await assert.rejects(runConfirmedOwnerAssetPilot(pins,async review=>{
    assert.equal(review.version,'202610');
    assert.equal(review.imageSha256,ASSET_PILOT_FIXTURE_SHA256);
    expiredClock=review.expiresAt;
    return review.confirmation;
  },make,()=>expiredClock));
  assert.equal(factories,0);assert.deepEqual(t.calls,[]);
  let prior='';
  await assert.rejects(runConfirmedOwnerAssetPilot(pins,async review=>{prior=review.confirmation;return '';},make,t.clock));
  await assert.rejects(runConfirmedOwnerAssetPilot({...pins,sourceCommit:'c'.repeat(40)},async review=>{
    assert.notEqual(review.confirmation,prior);return prior;
  },make,t.clock));
  assert.equal(factories,0);
  const receipt=await runConfirmedOwnerAssetPilot(pins,async review=>review.confirmation,make,t.clock);
  assert.equal(receipt.state,'uploaded-unverified');assert.equal(receipt.journalConfirmed,true);
  assert.equal(receipt.publicationEnabled,false);assert.equal(factories,1);
  assert.deepEqual(t.calls,['introspect','userinfo','initialize','introspect','userinfo','upload']);
  await assert.rejects(runConfirmedOwnerAssetPilot(pins,async()=>{throw Error('must not prompt again');},make,t.clock));
  assert.equal(factories,1);assert.equal(t.calls.length,6);
}));

test('diagnostic slot requires original pre-upload claim and preserves both journals with no replay',async()=>fixture(async(root,dir)=>{
  const {runConfirmedOwnerAssetPilot}=await import('../src/service/image-asset-pilot-confirmation.ts');
  const second=join(root,'.smm-linkedin-image-pilot','image-asset-pilot-diagnostic-02');
  const t=fake(second,'bad-destination'),pins={root,sourceCommit:'a'.repeat(40),runtimeSha256:'b'.repeat(64),slot:'diagnostic-02' as const};
  let factories=0;
  const make=()=>{factories++;return t.send;};
  await assert.rejects(runConfirmedOwnerAssetPilot(pins,async()=>{throw Error('no prompt');},make,t.clock));
  assert.equal(factories,0);
  const b=await prepareLinkedInAssetPilotCandidate(root,expiresAt,t.clock);
  const old=await claimAssetPilot(dir,b,b.hash,start);
  await old.initializing(start+1);await old.registered('urn:li:image:ORIGINAL_FIXTURE',start+2);
  await old.finish('unknown',start+3);
  const names=await readdir(dir),before=await Promise.all(names.map(n=>readFile(join(dir,n))));
  const candidate=await prepareLinkedInAssetPilotCandidate(root,expiresAt,t.clock,'diagnostic-02');
  assert.notEqual(candidate.hash,b.hash);
  await assert.rejects(claimAssetPilot(second,b,b.hash,start));
  await assert.rejects(claimAssetPilot(dir,candidate,candidate.hash,start));
  await assert.rejects(runConfirmedOwnerAssetPilot(pins,async()=>'',make,t.clock));
  assert.equal(factories,0);
  const receipt=await runConfirmedOwnerAssetPilot(pins,async review=>{
    assert.ok(review.confirmation.startsWith('DIAGNOSTIC-02 UPLOAD '));
    return review.confirmation;
  },make,t.clock);
  assert.equal(receipt.diagnostic,'CAPABILITY_ORIGIN_DENIED');
  assert.equal(receipt.state,'unknown');assert.equal(receipt.journalConfirmed,true);
  assert.equal((await inspectAssetPilotJournal(second)).diagnostic,receipt.diagnostic);
  assert.deepEqual(t.calls,['introspect','userinfo','initialize']);
  assert.deepEqual(await readdir(dir),names);
  assert.deepEqual(await Promise.all(names.map(n=>readFile(join(dir,n)))),before);
  await assert.rejects(runConfirmedOwnerAssetPilot(pins,async()=>{throw Error('no prompt');},make,t.clock));
  assert.equal(factories,1);assert.equal(t.calls.length,3);
  const outcome=await readFile(join(second,'05-outcome.json'),'utf8');
  assert.ok(outcome.includes('CAPABILITY_ORIGIN_DENIED'));
  for(const secret of [...Object.values(credentials),url,'evil.example'])assert.ok(!outcome.includes(secret));
}));

test('compatibility owner flow retains both journals and persists precise denial or one successful PUT',async()=>{
  for(const kind of ['path-denied','success'] as const)await fixture(async(root,dir)=>{
    const {runConfirmedOwnerAssetPilot}=await import('../src/service/image-asset-pilot-confirmation.ts');
    const second=join(root,'.smm-linkedin-image-pilot','image-asset-pilot-diagnostic-02');
    const third=join(root,'.smm-linkedin-image-pilot','image-asset-pilot-compatibility-03');
    const t=fake(third,'success');
    const b1=await prepareLinkedInAssetPilotCandidate(root,expiresAt,t.clock);
    const h1=await claimAssetPilot(dir,b1,b1.hash,start);
    await h1.initializing(start+1);await h1.registered('urn:li:image:ORIGINAL_FIXTURE',start+2);
    await h1.finish('unknown',start+3);
    const b2=await prepareLinkedInAssetPilotCandidate(root,expiresAt,t.clock,'diagnostic-02');
    const h2=await claimAssetPilot(second,b2,b2.hash,start+4);
    await h2.initializing(start+5);await h2.registered('urn:li:image:SECOND_FIXTURE',start+6);
    await h2.finish('unknown',start+7,'CAPABILITY_PATH_DENIED');
    const names1=await readdir(dir),names2=await readdir(second);
    const before1=await Promise.all(names1.map(n=>readFile(join(dir,n))));
    const before2=await Promise.all(names2.map(n=>readFile(join(second,n))));
    const send:typeof fetch=async(u,init)=>{
      const response=await t.send(u,init);
      if(kind==='path-denied'&&u===initialize){
        const body=await response.json();
        body.value.uploadUrl=body.value.uploadUrl.replace('/uploaded-image/','/unreviewed-artifact/');
        return Response.json(body);
      }
      return response;
    };
    const pins={root,sourceCommit:'a'.repeat(40),runtimeSha256:'b'.repeat(64),slot:'compatibility-03' as const};
    const receipt=await runConfirmedOwnerAssetPilot(pins,async review=>{
      assert.ok(review.confirmation.startsWith('COMPATIBILITY-03 UPLOAD '));
      return review.confirmation;
    },()=>send,t.clock);
    assert.equal(receipt.diagnostic,kind==='success'?'UPLOAD_ACCEPTED_UNVERIFIED':'PATH_ARTIFACT_DENIED');
    assert.equal(receipt.state,kind==='success'?'uploaded-unverified':'unknown');
    assert.equal(receipt.journalConfirmed,true);
    assert.equal(receipt.publicationEnabled,false);assert.equal(receipt.readinessVerified,false);
    assert.equal((await inspectAssetPilotJournal(third)).diagnostic,receipt.diagnostic);
    assert.deepEqual(t.calls,kind==='success'?['introspect','userinfo','initialize','introspect','userinfo','upload']:['introspect','userinfo','initialize']);
    assert.deepEqual(await readdir(dir),names1);assert.deepEqual(await readdir(second),names2);
    assert.deepEqual(await Promise.all(names1.map(n=>readFile(join(dir,n)))),before1);
    assert.deepEqual(await Promise.all(names2.map(n=>readFile(join(second,n)))),before2);
    await assert.rejects(runConfirmedOwnerAssetPilot(pins,async()=>{throw Error('must not prompt');},()=>send,t.clock));
    const outcome=await readFile(join(third,'05-outcome.json'),'utf8');
    assert.ok(!outcome.includes('unreviewed-artifact'));assert.ok(!outcome.includes(url));
  });
});
