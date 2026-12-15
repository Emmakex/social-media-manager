// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Pure offline contract fixtures. No provider transport or real identity.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { parseImagePlan,imagePlanHash } from '../src/core/linkedin-image-plan.ts';
import { REST_IMAGE_CONTRACT_VERSION,prepareRestImageInitializeCandidate,parseRestImageInitialization,
  prepareRestImageUploadCandidate,classifyRestImageUploadObservation,
  classifyRestImageAvailability,prepareRestImagePostCandidate,classifyRestImagePostObservation,ImageCapabilityError,
  parseProviderIssuedImageCapability,prepareProviderIssuedImageUploadCandidate } from '../src/providers/linkedin-rest-image-contract.ts';

const now=1700000000000;
const identity={subject:'CI_SIMULATION',clientId:'synthetic-fixture'};
const owner='urn:li:person:'+identity.subject;
const accountId='linkedin-personal:'+createHash('sha256').update(JSON.stringify([identity.clientId,identity.subject])).digest('hex');
const bytes=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGPQLIwEAAG6APQlexPzAAAAAElFTkSuQmCC','base64');
const plan=parseImagePlan({schema:'linkedin-single-image-v1',workspaceId:'smm-owner-workspace',
  draftId:'12345678-1234-4234-8234-123456789abc',planId:'22345678-1234-4234-8234-123456789abc',
  accountId,revision:1,text:'Escenora | Texto exacto: análisis <imagen> & prueba 📷\n\n#Escenora #ProducciónAudiovisual',visibility:'PUBLIC',expiresAt:now+120000,
  image:{assetId:'32345678-1234-4234-8234-123456789abc',sha256:createHash('sha256').update(bytes).digest('hex'),
    byteLength:bytes.length,mime:'image/png',width:1,height:1,altText:'Descripción alternativa exacta'}});
const image='urn:li:image:CI_IMAGE_1';
const uploadUrl='https://www.linkedin.com/dms-uploads/CI_IMAGE_1/uploaded-image/0?ca=vector_ads&cn=uploads&sync=0&v=beta&ut=synthetic';
const hash=imagePlanHash(plan);
const init=()=>({plan,approvedHash:hash,bytes:Buffer.from(bytes),identity:{...identity}});
const registration=()=>({value:{image,uploadUrl,uploadUrlExpiresAt:now+60000}});
const readiness=()=>({status:200,redirected:false,body:{owner,id:image,status:'AVAILABLE'},observedAt:now-1000});
const post=()=>({...init(),binding:{schema:'rest-image-upload-contract-v1' as const,version:REST_IMAGE_CONTRACT_VERSION,
  planId:plan.planId,hash,imageSha256:plan.image.sha256,accountId,image,uploadedAt:now-2000} as const,readiness:readiness()});

test('versioned offline initialization binds personal author, exact plan and bytes without credentials',()=>{
  const r=prepareRestImageInitializeCandidate(init(),now);
  assert.equal(r.url,'https://api.linkedin.com/rest/images?action=initializeUpload');
  assert.equal(r.headers['linkedin-version'],'202610');
  assert.equal(r.headers['x-restli-protocol-version'],'2.0.0');
  assert.deepEqual(JSON.parse(r.body),{initializeUploadRequest:{owner}});
  assert.equal(r.publicationEnabled,false);assert.equal(r.contractOnly,true);
  assert.equal(Object.hasOwn(r.headers,'authorization'),false);
  assert.throws(()=>prepareRestImageInitializeCandidate({...init(),identity:{...identity,subject:'other'}},now));
  assert.throws(()=>prepareRestImageInitializeCandidate({...init(),identity:{...identity,clientId:'other'}},now));
  const bad=init();bad.bytes[0]^=1;
  assert.throws(()=>prepareRestImageInitializeCandidate(bad,now));
  assert.throws(()=>prepareRestImageInitializeCandidate(init(),plan.expiresAt));
});
test('asynchronous registration rejects hostile or legacy URLs, mismatched IDs and expired capabilities',()=>{
  assert.deepEqual(parseRestImageInitialization(registration(),now),registration().value);
  for(const url of [
    uploadUrl.replace('https:','http:'),uploadUrl.replace('www.linkedin.com','www.linkedin.com.evil.example'),
    uploadUrl.replace('www.linkedin.com','www.linkedin.com@evil.example'),
    uploadUrl.replace('www.linkedin.com','www.linkedin.com:444'),
    uploadUrl.replace('www.linkedin.com','api.linkedin.com'),
    uploadUrl.replace('CI_IMAGE_1','OTHER'),uploadUrl.replace('uploaded-image','other-uploadedImage'),
    uploadUrl.replace('sync=0','sync=1'),uploadUrl+'&sync=0',uploadUrl+'#fragment',
    uploadUrl.replace('/0?','/0/../0?'),uploadUrl.replace('/uploaded-image/','/%75ploaded-image/')
  ])assert.throws(()=>parseRestImageInitialization({value:{...registration().value,uploadUrl:url}},now));
  assert.throws(()=>parseRestImageInitialization({value:{...registration().value,image:'urn:li:digitalmediaAsset:CI_IMAGE_1'}},now));
  assert.throws(()=>parseRestImageInitialization(registration(),now+60000));
});
test('readiness requires exact image, owner, HTTP success and explicit available status',()=>{
  const base={image,owner,status:200,redirected:false,body:{id:image,owner,status:'AVAILABLE'}};
  assert.equal(classifyRestImageAvailability(base),'available');
  for(const status of ['PROCESSING','WAITING_UPLOAD'])
    assert.equal(classifyRestImageAvailability({...base,body:{...base.body,status}}),'pending');
  assert.equal(classifyRestImageAvailability({...base,body:{...base.body,status:'PROCESSING_FAILED'}}),'failed');
  for(const v of [
    {...base,status:403},{...base,status:404},{...base,status:201},{...base,redirected:true},
    {...base,body:{...base.body,id:'urn:li:image:OTHER'}},
    {...base,body:{...base.body,owner:'urn:li:person:OTHER'}},
    {...base,body:{...base.body,status:'READY'}},{...base,body:null}
  ])assert.equal(classifyRestImageAvailability(v),'unknown');
});
test('post contract preserves commentary and ALT and refuses absent, stale or mismatched readiness',()=>{
  const r=prepareRestImagePostCandidate(post(),now);
  assert.equal(r.url,'https://api.linkedin.com/rest/posts');
  assert.deepEqual(JSON.parse(r.body),{author:owner,commentary:'Escenora \\| Texto exacto: análisis \\<imagen\\> & prueba 📷\n\n#Escenora #ProducciónAudiovisual',visibility:'PUBLIC',
    distribution:{feedDistribution:'MAIN_FEED',targetEntities:[],thirdPartyDistributionChannels:[]},
    content:{media:{id:image,altText:plan.image.altText}},lifecycleState:'PUBLISHED',isReshareDisabledByAuthor:false});
  assert.equal(r.publicationEnabled,false);assert.equal(Object.hasOwn(r.headers,'authorization'),false);
  for(const binding of [
    {...post().binding,hash:'f'.repeat(64)},{...post().binding,imageSha256:'f'.repeat(64)},
    {...post().binding,planId:plan.draftId},{...post().binding,accountId:'other'},
    {...post().binding,image:'urn:li:digitalmediaAsset:CI_IMAGE_1'},
    {...post().binding,uploadedAt:now+1}
  ])assert.throws(()=>prepareRestImagePostCandidate({...post(),binding},now));
  for(const ready of [
    {...readiness(),status:403},{...readiness(),status:201},{...readiness(),redirected:true},
    {...readiness(),observedAt:now+1},{...readiness(),observedAt:now-3000},
    {...readiness(),body:{id:image,owner,status:'PROCESSING'}},
    {...readiness(),body:{id:'urn:li:image:OTHER',owner,status:'AVAILABLE'}}
  ])assert.throws(()=>prepareRestImagePostCandidate({...post(),readiness:ready},now));
  assert.throws(()=>prepareRestImagePostCandidate({...post(),binding:{...post().binding,uploadedAt:now-40000},
    readiness:{...readiness(),observedAt:now-30001}},now));
  assert.throws(()=>prepareRestImagePostCandidate({...post(),approvedHash:'f'.repeat(64)},now));
  assert.throws(()=>prepareRestImagePostCandidate(post(),plan.expiresAt));
});
test('provider acceptance requires an exact receipt; all uncertain outcomes require reconciliation',()=>{
  for(const kind of ['share','ugcPost'])
    assert.deepEqual(classifyRestImagePostObservation(201,false,'urn:li:'+kind+':123'),{
      state:'accepted',providerId:'urn:li:'+kind+':123',verified:false,reconciliationRequired:false});
  for(const code of [400,401,403,404,413,415,422])
    assert.equal(classifyRestImagePostObservation(code,false,null).state,'failed');
  for(const [status,redirected,id] of [
    [201,false,null],[201,false,'urn:li:image:CI_IMAGE_1'],[201,false,'urn:li:share:123, urn:li:share:456'],
    [201,true,'urn:li:share:123'],[200,false,'urn:li:share:123'],[409,false,null],
    [429,false,null],[503,false,null],[302,false,null],[403,false,'urn:li:share:123']
  ] as const){
    assert.deepEqual(classifyRestImagePostObservation(status,redirected,id),
      {state:'unknown',verified:false,reconciliationRequired:true});
  }
});

test('asynchronous upload contract copies exact approved bytes and binds initialization to the plan',()=>{
  const make=()=>({...init(),initialization:{planId:plan.planId,hash,accountId,imageSha256:plan.image.sha256,
    version:REST_IMAGE_CONTRACT_VERSION,observedAt:now-1000,body:registration()} as const});
  const input=make(),r=prepareRestImageUploadCandidate(input,now);
  assert.equal(r.method,'PUT');assert.equal(r.url,uploadUrl);
  assert.equal(r.image,image);assert.equal(r.headers['content-type'],plan.image.mime);
  assert.equal(Object.hasOwn(r.headers,'authorization'),false);
  assert.equal(r.contractOnly,true);assert.equal(r.publicationEnabled,false);
  assert.deepEqual(r.body,bytes);
  input.bytes[0]^=1;assert.deepEqual(r.body,bytes);
  for(const initialization of [
    {...make().initialization,planId:plan.draftId},
    {...make().initialization,hash:'f'.repeat(64)},
    {...make().initialization,accountId:'other'},
    {...make().initialization,imageSha256:'f'.repeat(64)},
    {...make().initialization,observedAt:now+1},
    {...make().initialization,body:{value:{...registration().value,uploadUrlExpiresAt:now}}},
    {...make().initialization,body:{value:{...registration().value,uploadUrl:uploadUrl.replace('www.linkedin.com','evil.example')}}}
  ])assert.throws(()=>prepareRestImageUploadCandidate({...make(),initialization},now));
  assert.throws(()=>prepareRestImageUploadCandidate({...make(),identity:{...identity,subject:'other'}},now));
  assert.throws(()=>prepareRestImageUploadCandidate({...make(),bytes:Buffer.alloc(bytes.length)},now));
  assert.throws(()=>prepareRestImageUploadCandidate(make(),plan.expiresAt));
});
test('asynchronous upload response can never establish availability or publication eligibility',()=>{
  assert.deepEqual(classifyRestImageUploadObservation(201,false),
    {state:'uploaded-unverified',readinessVerified:false,publicationEnabled:false,reconciliationRequired:false});
  for(const status of [400,401,403,404,413,415,422])
    assert.equal(classifyRestImageUploadObservation(status,false).state,'failed');
  for(const status of [200,202,204,302,409,429,503]){
    const r=classifyRestImageUploadObservation(status,false);
    assert.deepEqual(r,{state:'unknown',readinessVerified:false,publicationEnabled:false,reconciliationRequired:true});
  }
  assert.equal(classifyRestImageUploadObservation(201,true).state,'unknown');
});

test('capability diagnostics contain only fixed categories for rejected URLs',()=>{
  const base=registration().value;
  const cases=[
    [{...base,uploadUrl:'not a URL'},'CAPABILITY_URL_INVALID'],
    [{...base,uploadUrlExpiresAt:'1700000060000'},'CAPABILITY_EXPIRY_INVALID'],
    [{...base,uploadUrlExpiresAt:now},'CAPABILITY_EXPIRED'],
    [{...base,uploadUrl:uploadUrl.replace('www.linkedin.com','evil.example')},'CAPABILITY_ORIGIN_DENIED'],
    [{...base,uploadUrl:uploadUrl.replace('www.linkedin.com','WWW.LINKEDIN.COM')},'CAPABILITY_URL_NONCANONICAL'],
    [{...base,uploadUrl:uploadUrl.replace('CI_IMAGE_1','OTHER')},'CAPABILITY_PATH_DENIED'],
    [{...base,uploadUrl:uploadUrl.replace('sync=0','sync=1')},'CAPABILITY_SYNC_DENIED']
  ] as const;
  for(const [value,code] of cases){
    assert.throws(()=>parseRestImageInitialization({value},now),
      e=>e instanceof ImageCapabilityError&&e.code===code&&e.message===code);
  }
  assert.deepEqual(parseRestImageInitialization(registration(),now),base);
});

test('feedshare image capability accepts only the exact returned HTTPS URL bound to the same image',()=>{
  const base=registration().value;
  const alternate=uploadUrl.replace('/uploaded-image/','/feedshare-uploadedImage/');
  assert.deepEqual(parseRestImageInitialization({value:{...base,uploadUrl:alternate}},now),
    {...base,uploadUrl:alternate});
  const prepared=prepareRestImageUploadCandidate({...init(),initialization:{
    planId:plan.planId,hash,accountId,imageSha256:plan.image.sha256,version:REST_IMAGE_CONTRACT_VERSION,
    observedAt:now-1000,body:{value:{...base,uploadUrl:alternate}}
  }},now);
  assert.equal(prepared.url,alternate);
  assert.deepEqual(prepared.body,bytes);
  for(const candidate of [
    alternate.replace('CI_IMAGE_1','OTHER'),
    alternate.replace('/0?','/1?'),
    alternate.replace('feedshare-uploadedImage','feedshare-uploadedVideo'),
    alternate.replace('feedshare-uploadedImage','Feedshare-uploadedImage'),
    alternate.replace('feedshare-uploadedImage','%66eedshare-uploadedImage'),
    alternate.replace('www.linkedin.com','evil.example'),
    alternate.replace('https:','http:'),
    alternate.replace('sync=0','sync=1'),alternate+'&sync=0',
    alternate+'#fragment',alternate.replace('/0?','/0/../0?')
  ])assert.throws(()=>parseRestImageInitialization({value:{...base,uploadUrl:candidate}},now));
});

test('path shape diagnostics disclose only fixed categories and never relax rejection',()=>{
  const base=registration().value;
  const cases=[
    [uploadUrl.replace('/dms-uploads/','/other-prefix/'),'PATH_PREFIX_DENIED'],
    [uploadUrl.replace('/0?','/0/extra?'),'PATH_SEGMENT_COUNT_DENIED'],
    [uploadUrl.replace('CI_IMAGE_1','OTHER'),'PATH_ID_MISMATCH'],
    [uploadUrl.replace('uploaded-image','unreviewed-artifact'),'PATH_ARTIFACT_DENIED'],
    [uploadUrl.replace('/0?','/1?'),'PATH_INDEX_DENIED']
  ] as const;
  for(const [value,shape] of cases)assert.throws(
    ()=>parseRestImageInitialization({value:{...base,uploadUrl:value}},now),
    e=>e instanceof ImageCapabilityError&&e.code==='CAPABILITY_PATH_DENIED'&&e.pathShape===shape&&e.message==='CAPABILITY_PATH_DENIED');
});

test('issued capability lab parser keeps opaque provider path and exact query while strict policy remains unchanged',()=>{
  const base=registration().value;
  const alternative='https://www.linkedin.com/dms-uploads/opaque-key/region/variant/artifact/part/0?ut=fixture%2Fvalue&v=beta';
  const observation={value:{...base,uploadUrl:alternative}};
  assert.throws(()=>parseRestImageInitialization(observation,now));
  assert.deepEqual(parseProviderIssuedImageCapability(observation,now),observation.value);
  const prepared=prepareProviderIssuedImageUploadCandidate({...init(),initialization:{
    planId:plan.planId,hash,accountId,imageSha256:plan.image.sha256,version:REST_IMAGE_CONTRACT_VERSION,
    observedAt:now-1000,body:observation
  }},now);
  assert.equal(prepared.url,alternative);assert.equal(prepared.image,image);
  assert.deepEqual(prepared.body,bytes);assert.equal(prepared.publicationEnabled,false);
  assert.throws(()=>prepareProviderIssuedImageUploadCandidate({...init(),initialization:{
    planId:plan.planId,hash,accountId:'other',imageSha256:plan.image.sha256,version:REST_IMAGE_CONTRACT_VERSION,
    observedAt:now-1000,body:observation
  }},now));
  for(const candidate of [
    alternative.replace('https:','http:'),alternative.replace('www.linkedin.com','www.linkedin.com.evil.example'),
    alternative.replace('www.linkedin.com','www.linkedin.com:444'),
    alternative.replace('www.linkedin.com','user:pass@www.linkedin.com'),
    alternative.replace('/dms-uploads/','/rest/posts/'),
    alternative.replace('/region/','/../'),alternative.replace('/region/','/%2e%2e/'),
    alternative.replace('/region/','/a%2fb/'),alternative.replace('/region/','/a%5cb/'),
    alternative.replace('/region/','/a%252fb/'),alternative.replace('/region/','//'),
    alternative.replace('/region/','/a;b/'),alternative.replace('/region/','/a%00b/'),
    alternative+'&sync=1',alternative+'&sync=0&sync=0',alternative+'&x=%0d',
    alternative+'&x=%zz',alternative+'#fragment',alternative.split('?')[0]
  ])assert.throws(()=>parseProviderIssuedImageCapability({value:{...base,uploadUrl:candidate}},now),ImageCapabilityError,'unsafe capability must be rejected');
  assert.throws(()=>parseProviderIssuedImageCapability(observation,base.uploadUrlExpiresAt));
});
