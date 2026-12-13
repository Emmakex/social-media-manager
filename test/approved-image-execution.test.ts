// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash,randomUUID } from 'node:crypto';
import { parseImagePlan,imagePlanHash } from '../src/core/linkedin-image-plan.ts';
import { linkedInScopes } from '../src/providers/linkedin-identity.ts';
import { createApprovedImageSessionPolicy } from '../src/providers/linkedin-image-asset-https.ts';
import { createApprovedImageExecution } from '../src/service/approved-image-execution.ts';
import { ImageExecutionLedger,type ImageExecutionRecord,type ImageExecutionGrant } from '../src/storage/image-execution-ledger.ts';
import type { ImageReviewRecord } from '../src/storage/image-review-ledger.ts';
const initial=1700000000000,workspace='smm-owner-workspace',epoch='e'.repeat(64);
const credentials={clientId:'fixture-app',clientSecret:'fixture-secret',accessToken:'fixture-token'},subject='FIXTURE_OWNER';
const accountId='linkedin-personal:'+createHash('sha256').update(JSON.stringify([credentials.clientId,subject])).digest('hex');
const image='urn:li:image:FIXTURE',owner='urn:li:person:'+subject,url='https://www.linkedin.com/dms-uploads/opaque/path/x?sync=0&cap=fixture';
test('general coordinator consumes one claim, sends only bound requests and stops on uncertain response or revoked authority',async()=>{
  for(const scenario of ['accepted','pending','pending-then-available','pending-revoked','unknown','revoked','bad-capability','lost-claim'] as const){
    let now=initial,reads=0;const clock=()=>now;
    const bytes=Buffer.from('normalized image fixture');
    const plan=parseImagePlan({schema:'linkedin-single-image-v1',workspaceId:workspace,accountId,revision:1,draftId:randomUUID(),planId:randomUUID(),
      text:'Escenora | Exact text\n\n#Escenora',visibility:'PUBLIC',expiresAt:now+120000,image:{assetId:randomUUID(),sha256:createHash('sha256').update(bytes).digest('hex'),byteLength:bytes.length,mime:'image/jpeg',width:16,height:16,altText:'Exact ALT'}});
    const hash=imagePlanHash(plan),q={draftId:plan.draftId,planId:plan.planId,hash};
    const review:ImageReviewRecord={_id:plan.planId,draftId:plan.draftId,workspaceId:workspace,accountId,approvedBy:'smm-owner',hash,
      imageSha256:plan.image.sha256,approvedAt:now-1000,expiresAt:plan.expiresAt,schema:'linkedin-image-review-v1',state:'reviewed',executionEligible:false};
    const grant:ImageExecutionGrant={schema:'image-execution-grant-v1',grantId:randomUUID(),epoch,approvedBy:'smm-owner',workspaceId:workspace,
      draftId:plan.draftId,planId:plan.planId,accountId,hash,imageSha256:plan.image.sha256,version:'202610',issuedAt:now-500,expiresAt:now+60000};
    const enrollment={credentials,subject,accountId,expiresAt:now/1000+3600},records=new Map<string,ImageExecutionRecord>(),calls:string[]=[];
    const ledger=new ImageExecutionLedger({
      async insertOne(r){if(records.has(r._id))throw Error('duplicate');records.set(r._id,structuredClone(r));if(scenario==='lost-claim')throw Error('lost acknowledgement');},
      async compareAndAdvance(p,n){if(JSON.stringify(records.get(p._id))!==JSON.stringify(p))return false;records.set(n._id,structuredClone(n));return true;},
      async findOne(w,d,id){const r=records.get(id);return r&&r.workspaceId===w&&r.draftId===d?structuredClone(r):null;}
    });
    let revoked=false;
    const runtime=createApprovedImageExecution({ledger,now:clock,waitForReadiness:async ms=>{assert.equal(ms,2000);now+=ms;if(scenario==='pending-revoked')revoked=true;},readEnrollment:async()=>enrollment,resolveAuthorizedSnapshot:async()=>{
      if(revoked)throw Error('revoked');return {plan,review,grant,epoch,bytes};
    },sessionFactory:target=>createApprovedImageSessionPolicy(target,async r=>{
      calls.push(r.method+' '+r.url);
      const stage=records.get(plan.planId)?.stage;
      const reply=(status:number,body:unknown,restliId?:string)=>({status,contentType:'application/json',body:Buffer.from(JSON.stringify(body)),restliId});
      if(r.url==='https://www.linkedin.com/oauth/v2/introspectToken')return reply(200,{active:true,auth_type:'3L',client_id:credentials.clientId,expires_at:enrollment.expiresAt,scope:linkedInScopes.join(',')});
      assert.equal(r.headers.authorization,'Bearer '+credentials.accessToken);
      if(r.url==='https://api.linkedin.com/v2/userinfo')return reply(200,{sub:subject,name:'Fixture'});
      if(r.url.endsWith('action=initializeUpload')){
        assert.equal(stage,'registering');assert.equal(r.method,'POST');assert.deepEqual(JSON.parse(r.body.toString()),{initializeUploadRequest:{owner}});
        if(scenario==='revoked')revoked=true;
        return reply(200,{value:{image,uploadUrl:scenario==='bad-capability'?'https://invalid.example/upload':url,uploadUrlExpiresAt:now+60000}});
      }
      if(r.method==='PUT'){assert.equal(stage,'uploading');assert.equal(r.url,url);assert.deepEqual(r.body,bytes);assert.equal(r.headers['content-type'],'image/jpeg');return reply(201,null);}
      if(r.method==='GET'){
        assert.equal(stage,'checking');assert.equal(r.url,'https://api.linkedin.com/rest/images/'+encodeURIComponent(image));
        assert.equal(r.headers['linkedin-version'],'202610');reads++;return reply(200,{id:image,owner,status:scenario==='pending'||scenario==='pending-revoked'||(scenario==='pending-then-available'&&reads===1)?'PROCESSING':'AVAILABLE'});
      }
      assert.equal(stage,'submitting');assert.equal(r.url,'https://api.linkedin.com/rest/posts');assert.equal(r.headers['linkedin-version'],'202610');
      const body=JSON.parse(r.body.toString());assert.equal(body.commentary,'Escenora \\| Exact text\n\n#Escenora');assert.deepEqual(body.content,{media:{id:image,altText:plan.image.altText}});
      if(scenario==='unknown')throw Error('socket lost');
      return reply(201,null,'urn:li:share:123');
    },clock)});
    if(scenario==='lost-claim'){await assert.rejects(runtime.apply(q));assert.equal(calls.length,0);continue;}
    const result=await runtime.apply(q);
    assert.equal(result.state,scenario==='accepted'||scenario==='pending-then-available'?'accepted':'unknown');
    assert.equal(result.retryAllowed,false);assert.equal(result.publicationEnabled,false);
    assert.equal(calls.filter(s=>s==='POST https://api.linkedin.com/rest/posts').length,scenario==='accepted'||scenario==='pending-then-available'||scenario==='unknown'?1:0);
    assert.equal(calls.filter(s=>s.startsWith('PUT ')).length,scenario==='revoked'||scenario==='bad-capability'?0:1);
    assert.equal(records.get(plan.planId)?.imageUrn,image);
    assert.equal(reads,scenario==='pending'?3:scenario==='pending-then-available'?2:scenario==='revoked'||scenario==='bad-capability'?0:1);
    assert.equal(records.get(plan.planId)?.readinessChecks,reads);
    assert.ok(!JSON.stringify(result).includes('urn:li:'));assert.ok(!JSON.stringify([...records.values()]).includes(url));
    const n=calls.length;await assert.rejects(runtime.apply(q));assert.equal(calls.length,n);
  }
});
