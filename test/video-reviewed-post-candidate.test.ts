// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { videoPlanHash } from '../src/core/linkedin-video-plan.ts';
import { prepareReviewedVideoPostCandidate } from '../src/runtime/video-reviewed-post-candidate.ts';
import { draft } from '../src/runtime/video-owner-post.ts';
import { encodeLinkedInCommentary } from '../src/providers/linkedin-little-text.ts';
const identity={accountId:'linkedin-personal:'+'a'.repeat(64),owner:'urn:li:person:fixture'};
const receipt={owner:identity.owner,video:'urn:li:video:fixture',sha256:'b'.repeat(64),byteLength:149254193,parts:36};
const p={schema:'linkedin-single-video-v1',workspaceId:'smm-owner-workspace',draftId:'12345678-1234-4234-8234-123456789abc',planId:'22345678-1234-4234-8234-123456789abc',accountId:identity.accountId,revision:1,title:draft.title,text:draft.commentary,visibility:'PUBLIC',expiresAt:2000,video:{sha256:receipt.sha256,byteLength:receipt.byteLength}};
const h=videoPlanHash(p);
test('full reviewed commercial commentary and original video share one exact provider payload',()=>{
  const candidate=prepareReviewedVideoPostCandidate(p,h,identity,receipt,1000);
  const body=JSON.parse(candidate.body);
  assert.ok(Object.isFrozen(candidate));
  assert.equal(candidate.publicationEnabled,false);
  assert.equal(candidate.reviewHash,h);
  assert.equal(candidate.providerVersion,'202610');
  assert.equal(body.author,identity.owner);
  assert.equal(body.commentary,encodeLinkedInCommentary(p.text));
  assert.equal(body.commentary.replace(/\\([|{}@\[\]()<>#\\*_~])/g,'$1'),p.text);
  assert.ok(body.commentary.includes('🎬'));
  assert.ok(body.commentary.endsWith('#BrandedContent'));
  assert.deepEqual(body.content,{media:{title:p.title,id:receipt.video}});
});
test('refuse missing or changed text, wrong account, mismatched original, owner or invalid receipt',()=>{
  for(const plan of [{...p,text:''},{...p,text:' '},{...p,text:'different'},{...p,title:'different'}]){
    assert.throws(()=>prepareReviewedVideoPostCandidate(plan,h,identity,receipt,1000));
  }
  assert.throws(()=>videoPlanHash({...p,text:' '}));
  assert.throws(()=>prepareReviewedVideoPostCandidate(p,h,{...identity,accountId:'linkedin-personal:'+'c'.repeat(64)},receipt,1000));
  for(const r of [{...receipt,owner:'urn:li:person:other'},{...receipt,video:'urn:li:image:wrong'},{...receipt,sha256:'d'.repeat(64)},{...receipt,byteLength:32},{...receipt,parts:35}]){
    assert.throws(()=>prepareReviewedVideoPostCandidate(p,h,identity,r,1000));
  }
  assert.throws(()=>prepareReviewedVideoPostCandidate(p,h,identity,receipt,2000));
});
