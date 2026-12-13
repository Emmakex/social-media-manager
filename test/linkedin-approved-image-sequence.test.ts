// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { parseImagePlan,imagePlanHash } from '../src/core/linkedin-image-plan.ts';
import { createApprovedImageSequence } from '../src/providers/linkedin-approved-image-sequence.ts';
const now0=1700000000000,identity={subject:'FIXTURE_OWNER',clientId:'fixture-app'};
const image='urn:li:image:FIXTURE',owner='urn:li:person:'+identity.subject;
const accountId='linkedin-personal:'+createHash('sha256').update(JSON.stringify([identity.clientId,identity.subject])).digest('hex');
const url='https://www.linkedin.com/dms-uploads/opaque/path/other/final?cap=fixture&sync=0';
function fixture(mime:'image/png'|'image/jpeg'='image/png'){
  let now=now0;const bytes=Buffer.from(mime==='image/png'?'normalized PNG fixture':'normalized JPEG fixture');
  const plan=parseImagePlan({schema:'linkedin-single-image-v1',workspaceId:'smm-owner-workspace',accountId,
    draftId:'12345678-1234-4234-8234-123456789abc',planId:'22345678-1234-4234-8234-123456789abc',revision:1,text:'Escenora | Texto exacto aprobado\n\n#Escenora',visibility:'PUBLIC',expiresAt:now+120000,
    image:{assetId:'32345678-1234-4234-8234-123456789abc',sha256:createHash('sha256').update(bytes).digest('hex'),byteLength:bytes.length,mime,width:16,height:16,altText:'ALT exacto'}});
  const input={plan,approvedHash:imagePlanHash(plan),bytes,identity};
  const sequence=createApprovedImageSequence(input,()=>now);
  const register={status:200,redirected:false,body:{value:{image,uploadUrl:url,uploadUrlExpiresAt:now+60000}}};
  const available={status:200,redirected:false,body:{id:image,owner,status:'AVAILABLE'}};
  const upload={status:201,redirected:false,body:null};
  const advance=()=>{sequence.initialize();sequence.observeRegistration(register);sequence.upload();sequence.observeUpload(upload);sequence.checkAvailability();};
  return {sequence,plan,bytes,input,register,available,upload,advance,setNow:(n:number)=>{now=n;}};
}
test('arbitrary approved normalized PNG/JPEG plan produces exact versioned sequence without credentials or publication',()=>{
  for(const mime of ['image/png','image/jpeg'] as const){
    const f=fixture(mime),s=f.sequence;
    const init=s.initialize();assert.equal(init.url,'https://api.linkedin.com/rest/images?action=initializeUpload');
    assert.equal(init.publicationEnabled,false);assert.equal(init.headers['linkedin-version'],'202610');
    s.observeRegistration(f.register);
    f.register.body.value.uploadUrl='https://invalid.example/';
    const expected=Buffer.from(f.bytes);f.bytes.fill(0);
    const put=s.upload();assert.equal(put.url,url);assert.equal(put.headers['content-type'],mime);assert.deepEqual(put.body,expected);
    put.body.fill(1);
    s.observeUpload(f.upload);
    const get=s.checkAvailability();assert.equal(get.url,'https://api.linkedin.com/rest/images/'+encodeURIComponent(image));
    s.observeAvailability(f.available);f.available.body.id='urn:li:image:OTHER';
    const post=s.post();assert.equal(post.url,'https://api.linkedin.com/rest/posts');assert.equal(post.publicationEnabled,false);
    assert.deepEqual(JSON.parse(post.body).content,{media:{id:image,altText:f.plan.image.altText}});
    assert.equal(JSON.parse(post.body).commentary,'Escenora \\| Texto exacto aprobado\n\n#Escenora');
    for(const request of [init,put,get,post])assert.equal(Object.hasOwn(request.headers,'authorization'),false);
    f.setNow(f.plan.expiresAt+1);
    const r=s.observePost({status:201,redirected:false,body:null,restliId:'urn:li:share:123'});
    assert.equal(r.state,'accepted');assert.equal(r.verified,false);assert.equal(r.retryAllowed,false);
    assert.throws(()=>s.post());
  }
});
test('wrong order, rejected capability, upload failure, stale or mismatched availability stop sequence',()=>{
  for(const scenario of ['order','host','upload','owner','stale','unknown-post'] as const){
    const f=fixture(),s=f.sequence;
    if(scenario==='order')assert.throws(()=>s.post());
    else if(scenario==='host'){s.initialize();f.register.body.value.uploadUrl='https://invalid.example/';assert.throws(()=>s.observeRegistration(f.register));}
    else if(scenario==='upload'){s.initialize();s.observeRegistration(f.register);s.upload();assert.throws(()=>s.observeUpload({...f.upload,status:403}));}
    else{
      f.advance();
      if(scenario==='owner')assert.throws(()=>s.observeAvailability({...f.available,body:{...f.available.body,owner:'urn:li:person:OTHER'}}));
      else{
        s.observeAvailability(f.available);
        if(scenario==='stale'){f.setNow(now0+30001);assert.throws(()=>s.post());}
        else{s.post();assert.equal(s.observePost({status:201,redirected:false,body:null}).state,'unknown');}
      }
    }
    assert.equal(s.state(),'stopped');assert.throws(()=>s.initialize());
  }
  const f=fixture();assert.throws(()=>createApprovedImageSequence({...f.input,approvedHash:'f'.repeat(64)},()=>now0));
});
