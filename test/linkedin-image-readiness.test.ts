// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Synthetic owner and closed request fixtures only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,mkdir,chmod,readFile,readdir,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { saveOwnerEnrollment } from '../src/providers/linkedin-vault.ts';
import { linkedInScopes } from '../src/providers/linkedin-identity.ts';
import { createAssetPilotBinding,claimAssetPilot,assetPilotDirectory,type AssetPilotSlot } from '../src/storage/image-asset-pilot-journal.ts';
import { ASSET_PILOT_FIXTURE_SHA256 } from '../src/providers/linkedin-image-asset-pilot.ts';
import { readOwnerEnrollment } from '../src/providers/linkedin-enrollment-reader.ts';
import { runImageReadinessCandidate,runVersionedImageReadinessCandidate,classifyReadinessError,inspectVerifiedIssuedReadiness } from '../src/providers/linkedin-image-readiness.ts';
import { runIssuedImagePostCandidate } from '../src/providers/linkedin-issued-image-post-once.ts';
import { issuedImagePostDraft } from '../src/providers/linkedin-issued-image-post-candidate.ts';
import { createIssuedPostRequestPolicy } from '../src/providers/linkedin-image-asset-https.ts';
const now=1700000000000,clock=()=>now,creds={clientId:'fixture-app',clientSecret:'fixture-secret',accessToken:'fixture-token'};
const member={subject:'fixture-member',displayName:'Fixture Owner',expiresAt:now/1000+3600,scopes:linkedInScopes};
const image='urn:li:image:READINESS_FIXTURE',owner='urn:li:person:'+member.subject;
async function fixture(fn:(root:string,parent:string)=>Promise<void>){
  const root=await mkdtemp(join(tmpdir(),'smm-readiness-'));
  try{
    await chmod(root,0o700);
    const parent=join(root,'.smm-linkedin-image-pilot'),vault=join(root,'.smm-linkedin-personal');
    await mkdir(parent,{mode:0o700});await saveOwnerEnrollment(vault,creds,member);
    const e=await readOwnerEnrollment(vault,clock);
    const slots=['original','diagnostic-02','compatibility-03','issued-04'] as const;
    for(const slot of slots){
      const b=createAssetPilotBinding(e.accountId,ASSET_PILOT_FIXTURE_SHA256,now+60000,slot);
      const h=await claimAssetPilot(join(parent,assetPilotDirectory(slot)),b,b.hash,now-10000);
      await h.initializing(now-9000);await h.registered(slot==='issued-04'?image:'urn:li:image:OLD_'+slot,now-8000);
      if(slot==='issued-04'){await h.uploading(now-7000);await h.finish('uploaded-unverified',now-6000,'UPLOAD_ACCEPTED_UNVERIFIED');}
      else await h.finish('unknown',now-6000,slot==='diagnostic-02'?'CAPABILITY_PATH_DENIED':slot==='compatibility-03'?'PATH_SEGMENT_COUNT_DENIED':undefined);
    }
    await fn(root,parent);
  }finally{await rm(root,{recursive:true,force:true});}
}
test('readiness checks one exact issued image, retains all uploads, redacts response and never retries',async()=>{
  for(const scenario of ['available','pending','denied','wrong-owner','wrong-image','revoked','socket'] as const)await fixture(async(root,parent)=>{
    const calls:string[]=[];
    const send:typeof fetch=async(url,init)=>{
      assert.equal(init?.redirect,'error');assert.equal(init?.cache,'no-store');
      calls.push(String(url));
      if(calls.length===1)return Response.json({active:scenario!=='revoked',auth_type:'3L',client_id:creds.clientId,expires_at:member.expiresAt,scope:linkedInScopes.join(',')});
      if(calls.length===2)return Response.json({sub:member.subject,name:member.displayName});
      assert.equal(url,'https://api.linkedin.com/rest/images/'+encodeURIComponent(image));assert.equal(init?.method,'GET');
      const h=new Headers(init?.headers);assert.equal(h.get('linkedin-version'),null);assert.equal(h.get('x-restli-protocol-version'),'2.0.0');assert.equal(h.get('authorization'),'Bearer '+creds.accessToken);
      if(scenario==='socket')throw Error('private response');
      if(scenario==='denied')return new Response(null,{status:403});
      return Response.json({id:scenario==='wrong-image'?'urn:li:image:OTHER':image,owner:scenario==='wrong-owner'?'urn:li:person:OTHER':owner,status:scenario==='pending'?'PROCESSING':'AVAILABLE',downloadUrl:'https://example.invalid/private-secret'});
    };
    const snapshot=async()=>Promise.all((['original','diagnostic-02','compatibility-03','issued-04'] as AssetPilotSlot[]).map(async slot=>{
      const dir=join(parent,assetPilotDirectory(slot));return Promise.all((await readdir(dir)).sort().map(n=>readFile(join(dir,n))));
    }));
    const before=await snapshot(),input={root,sourceCommit:'a'.repeat(40),runtimeSha256:'b'.repeat(64)};
    await assert.rejects(runImageReadinessCandidate(input,async()=>'',()=>send,clock));assert.equal(calls.length,0);
    const r=await runImageReadinessCandidate(input,async x=>x.confirmation,()=>send,clock);
    assert.equal(r.state,scenario==='available'?'available':scenario==='pending'?'pending':scenario==='denied'?'denied':'unknown');
    assert.equal(r.readinessVerified,scenario==='available');assert.equal(r.publicationEnabled,false);assert.equal(r.retryAllowed,false);
    assert.equal(calls.length,scenario==='revoked'?1:3);
    const dir=join(parent,'image-readiness-01');
    for(const n of await readdir(dir)){
      const data=await readFile(join(dir,n),'utf8');
      for(const secret of [image,owner,creds.accessToken,creds.clientSecret,'private-secret'])assert.ok(!data.includes(secret));
    }
    assert.deepEqual(await snapshot(),before);
    await assert.rejects(runImageReadinessCandidate(input,async x=>x.confirmation,()=>send,clock));
    assert.equal(calls.length,scenario==='revoked'?1:3);
  });
});

test('versioned readiness requires exact prior 400, consumes one new claim and emits only fixed categories',async()=>{
  for(const scenario of ['available','denied','version','bad-request','missing-predecessor','wrong-pin'] as const)await fixture(async(root,parent)=>{
    const calls:string[]=[];
    const identity=(n:number)=>n===1?Response.json({active:true,auth_type:'3L',client_id:creds.clientId,expires_at:member.expiresAt,scope:linkedInScopes.join(',')}):Response.json({sub:member.subject,name:member.displayName});
    const pins={root,sourceCommit:'5571081a41cf8eb75cdf1db87c51fddf00d270c0',runtimeSha256:'33a44002e9325102d5c6b62ded489d780fa5de598991538bc3c83187718ce48f'};
    if(scenario!=='missing-predecessor'){
      const prior=await runImageReadinessCandidate(scenario==='wrong-pin'?{...pins,sourceCommit:'a'.repeat(40)}:pins,async x=>x.confirmation,()=>async(url,init)=>{
        calls.push(String(url));if(calls.length<3)return identity(calls.length);
        assert.equal(new Headers(init?.headers).get('linkedin-version'),null);
        return new Response(null,{status:400});
      },clock);
      assert.equal(prior.httpStatus,400);
    }
    const input={...pins,sourceCommit:'feb69c50a891abd6da83d76cfd61c67e43a7b60a'},previous=join(parent,'image-readiness-01');
    const before=scenario==='missing-predecessor'?null:await Promise.all((await readdir(previous)).sort().map(n=>readFile(join(previous,n))));
    calls.length=0;
    const run=()=>runVersionedImageReadinessCandidate(input,async x=>{assert.equal(x.mode,'versioned-202610-diagnostic');assert.ok(x.confirmation.startsWith('READINESS-02 GET '));return x.confirmation;},()=>async(url,init)=>{
      calls.push(String(url));if(calls.length<3)return identity(calls.length);
      assert.equal(url,'https://api.linkedin.com/rest/images/'+encodeURIComponent(image));
      const h=new Headers(init?.headers);assert.equal(h.get('linkedin-version'),'202610');assert.equal(h.get('x-restli-protocol-version'),'2.0.0');assert.equal(init?.method,'GET');
      if(scenario==='available')return Response.json({id:image,owner,status:'AVAILABLE',downloadUrl:'https://example.invalid/private-secret'});
      return Response.json({code:scenario==='version'?'VERSION_NOT_SUPPORTED':'PRIVATE_RAW_CODE',message:'private-secret '+image},{status:scenario==='denied'?403:400});
    },clock);
    if(scenario==='missing-predecessor'||scenario==='wrong-pin'){await assert.rejects(run());assert.equal(calls.length,0);return;}
    const r=await run();
    assert.equal(r.diagnostic,scenario==='available'?'IMAGE_AVAILABLE':scenario==='denied'?'GET_PERMISSION_DENIED':scenario==='version'?'GET_VERSION_RELATED_ERROR':'GET_BAD_REQUEST');
    assert.equal(r.publicationEnabled,false);assert.equal(r.readinessVerified,scenario==='available');
    if(scenario==='available'){
      const e=await inspectVerifiedIssuedReadiness(root,clock);
      assert.equal(e.image,image);assert.equal(e.historicalAvailableAt,now);assert.equal(calls.length,3);
    }else await assert.rejects(inspectVerifiedIssuedReadiness(root,clock));
    const dir=join(parent,'image-readiness-02');
    for(const n of await readdir(dir)){
      const data=await readFile(join(dir,n),'utf8');
      for(const secret of [image,owner,creds.accessToken,'private-secret','PRIVATE_RAW_CODE','VERSION_NOT_SUPPORTED'])assert.ok(!data.includes(secret));
    }
    assert.deepEqual(await Promise.all((await readdir(previous)).sort().map(n=>readFile(join(previous,n)))),before);
    await assert.rejects(run());assert.equal(calls.length,3);
  });
  assert.equal(classifyReadinessError(429,null),'GET_RATE_LIMITED');
  assert.equal(classifyReadinessError(503,null),'GET_PROVIDER_ERROR');
  assert.equal(classifyReadinessError(400,{message:'LinkedIn-Version is required'}),'GET_VERSION_RELATED_ERROR');
});

test('issued image post requires retained success, exact approval and fresh availability; one durable claim only',async()=>{
  for(const scenario of ['accepted','denied','missing-id','socket','pending','wrong-owner','cancel','missing-readiness'] as const)await fixture(async(root,parent)=>{
    const pins={root,sourceCommit:'5571081a41cf8eb75cdf1db87c51fddf00d270c0',runtimeSha256:'33a44002e9325102d5c6b62ded489d780fa5de598991538bc3c83187718ce48f'};
    const claims={active:true,auth_type:'3L',client_id:creds.clientId,expires_at:member.expiresAt,scope:linkedInScopes.join(',')};
    const identity={sub:member.subject,name:member.displayName},available={id:image,owner,status:'AVAILABLE'};
    const prior=(status:number)=>{let n=0;return ()=>async()=>{n++;return n===1?Response.json(claims):n===2?Response.json(identity):status===200?Response.json(available):new Response(null,{status});};};
    await runImageReadinessCandidate(pins,async x=>x.confirmation,prior(400),clock);
    if(scenario!=='missing-readiness')await runVersionedImageReadinessCandidate({...pins,sourceCommit:'feb69c50a891abd6da83d76cfd61c67e43a7b60a'},async x=>x.confirmation,prior(200),clock);
    const previous=(await readdir(parent)).sort();
    const snapshot=async()=>Promise.all(previous.map(async name=>Promise.all((await readdir(join(parent,name))).sort().map(n=>readFile(join(parent,name,n))))));
    const before=await snapshot(),calls:string[]=[];
    const postInput={...pins,sourceCommit:'c'.repeat(40)};
    const run=()=>runIssuedImagePostCandidate(postInput,async x=>{
      assert.equal(x.commentary,issuedImagePostDraft.commentary);assert.equal(x.altText,issuedImagePostDraft.altText);assert.equal(x.visibility,'PUBLIC');
      return scenario==='cancel'?'':x.confirmation;
    },target=>createIssuedPostRequestPolicy(target,async r=>{
      calls.push(r.method+' '+r.url);
      const reply=(status:number,body:unknown,restliId?:string)=>({status,body:Buffer.from(JSON.stringify(body)),contentType:'application/json',restliId});
      if(calls.length===1)return reply(200,claims);
      if(calls.length===2)return reply(200,identity);
      if(calls.length===3)return reply(200,{...available,status:scenario==='pending'?'PROCESSING':'AVAILABLE',owner:scenario==='wrong-owner'?'urn:li:person:OTHER':owner,downloadUrl:'https://example.invalid/private-secret'});
      assert.equal(r.url,'https://api.linkedin.com/rest/posts');assert.equal(r.method,'POST');assert.equal(r.headers['linkedin-version'],'202610');
      const payload=JSON.parse(r.body.toString());assert.equal(payload.author,owner);assert.equal(payload.commentary,issuedImagePostDraft.commentary);
      assert.deepEqual(payload.content,{media:{id:image,altText:issuedImagePostDraft.altText}});
      if(scenario==='socket')throw Error('private failure');
      if(scenario==='denied')return reply(403,{message:'private-secret'});
      return reply(201,{},scenario==='missing-id'?undefined:'urn:li:share:123');
    },clock),clock);
    if(scenario==='cancel'||scenario==='missing-readiness'){await assert.rejects(run());assert.equal(calls.length,0);return;}
    const r=await run();
    assert.equal(r.state,scenario==='accepted'?'accepted':scenario==='denied'?'failed':scenario==='pending'||scenario==='wrong-owner'?'not-posted':'unknown');
    assert.equal(r.verified,false);assert.equal(r.retryAllowed,false);assert.equal(r.publicationEnabled,false);
    assert.equal(calls.length,scenario==='pending'||scenario==='wrong-owner'?3:4);
    assert.equal(r.providerIdKnown,scenario==='accepted');assert.ok(!JSON.stringify(r).includes('urn:li:share:123'));
    const dir=join(parent,'image-post-01');
    for(const n of await readdir(dir)){const data=await readFile(join(dir,n),'utf8');for(const secret of [image,owner,creds.accessToken,creds.clientSecret,'private-secret'])assert.ok(!data.includes(secret));}
    assert.deepEqual(await snapshot(),before);
    await assert.rejects(run());assert.equal(calls.length,scenario==='pending'||scenario==='wrong-owner'?3:4);
  });
});
