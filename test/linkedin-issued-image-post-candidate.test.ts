// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createIssuedImagePostReview,prepareIssuedImagePostPayload,issuedImagePostDraft } from '../src/providers/linkedin-issued-image-post-candidate.ts';
const now=1700000000000,identity={subject:'FIXTURE_OWNER',clientId:'fixture-app'};
const image='urn:li:image:ISSUED_FIXTURE',owner='urn:li:person:'+identity.subject;
const evidence={accountId:'linkedin-personal:'+createHash('sha256').update(JSON.stringify([identity.clientId,identity.subject])).digest('hex'),
  image,uploadHash:'a'.repeat(64),uploadedAt:now-120000,evidenceDigest:'b'.repeat(64),historicalAvailableAt:now-60000};
const pins={sourceCommit:'c'.repeat(40),runtimeSha256:'d'.repeat(64)};
test('issued post review binds prior evidence and exact public content; fresh availability still required',()=>{
  const review=createIssuedImagePostReview(evidence,pins,now+60000,now);
  const readiness={status:200,redirected:false,body:{id:image,owner,status:'AVAILABLE'},observedAt:now-1000};
  const input={review,approvedHash:review.hash,identity,readiness};
  const r=prepareIssuedImagePostPayload(input,now);
  assert.equal(r.url,'https://api.linkedin.com/rest/posts');assert.equal(r.method,'POST');
  assert.equal(r.headers['linkedin-version'],'202610');assert.equal(Object.hasOwn(r.headers,'authorization'),false);
  assert.equal(r.publicationEnabled,false);assert.equal(r.contractOnly,true);
  const body=JSON.parse(r.body);
  assert.equal(body.author,owner);assert.equal(body.commentary,issuedImagePostDraft.commentary);
  assert.deepEqual(body.content,{media:{id:image,altText:issuedImagePostDraft.altText}});
  assert.equal(body.visibility,'PUBLIC');
  for(const obs of [{...readiness,observedAt:now-30001},{...readiness,observedAt:now+1},{...readiness,status:403},
    {...readiness,redirected:true},{...readiness,body:{id:image,owner,status:'PROCESSING'}},{...readiness,body:{id:'urn:li:image:OTHER',owner,status:'AVAILABLE'}}])
    assert.throws(()=>prepareIssuedImagePostPayload({...input,readiness:obs},now));
  assert.throws(()=>prepareIssuedImagePostPayload({...input,approvedHash:'e'.repeat(64)},now));
  assert.throws(()=>prepareIssuedImagePostPayload({...input,identity:{...identity,subject:'OTHER'}},now));
  assert.throws(()=>prepareIssuedImagePostPayload({...input,review:{...review,evidence:{...evidence,evidenceDigest:'e'.repeat(64)}}},now));
  assert.throws(()=>prepareIssuedImagePostPayload(input,review.expiresAt));
  assert.notEqual(createIssuedImagePostReview({...evidence,evidenceDigest:'e'.repeat(64)},pins,now+60000,now).hash,review.hash);
});
