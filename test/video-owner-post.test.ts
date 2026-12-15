// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildVideoPostPayload,classifyVideoPostReceipt,encodeVideoPostCommentary } from '../src/providers/linkedin-video-upload-https.ts';
import { draft,videoPostReview } from '../src/runtime/video-owner-post.ts';
const receipt={owner:'urn:li:person:fixture',video:'urn:li:video:fixture',sha256:'cfea793ef51a216cc2e18ece0b63c63a5fa7e76acff6616f240fff2df2bb3e08',byteLength:149254193,parts:36};
const account='linkedin-personal:'+'a'.repeat(64);
test('post references existing video only, exact text, public and fixed author',()=>{
  const body=JSON.parse(buildVideoPostPayload(receipt.owner,receipt.video,draft.commentary,draft.title));
  assert.equal(body.author,receipt.owner);
  assert.equal(body.commentary,encodeVideoPostCommentary(draft.commentary));
  assert.ok(body.commentary.startsWith('Escenora \\| Una nueva generación'));
  assert.ok(body.commentary.endsWith('#BrandedContent'));
  assert.equal(body.commentary.replace(/\\([|{}@\[\]()<>#\\*_~])/g,'$1'),draft.commentary);
  assert.equal(body.visibility,'PUBLIC');
  assert.equal(body.lifecycleState,'PUBLISHED');
  assert.deepEqual(body.content,{media:{title:draft.title,id:receipt.video}});
  assert.throws(()=>buildVideoPostPayload(receipt.owner,'urn:li:image:wrong',draft.commentary,draft.title));
  assert.throws(()=>buildVideoPostPayload('urn:li:organization:1',receipt.video,draft.commentary,draft.title));
});
test('review hash binds video, account, original, exact payload and expiry',()=>{
  const h=videoPostReview(receipt,account,2000,1000);
  assert.match(h,/^[a-f0-9]{64}$/);
  assert.notEqual(h,videoPostReview({...receipt,video:'urn:li:video:other'},account,2000,1000));
  assert.notEqual(h,videoPostReview({...receipt,sha256:'d'.repeat(64)},account,2000,1000));
  assert.notEqual(h,videoPostReview(receipt,'linkedin-personal:'+'b'.repeat(64),2000,1000));
  assert.notEqual(h,videoPostReview(receipt,account,2001,1000));
  assert.throws(()=>videoPostReview(receipt,account,1000,1000));
});
test('only HTTP 201 and valid provider receipt count as accepted; ambiguous results never imply success',()=>{
  assert.deepEqual(classifyVideoPostReceipt(201,'urn:li:ugcPost:123'),{state:'accepted',providerId:'urn:li:ugcPost:123'});
  assert.equal(classifyVideoPostReceipt(201,null).state,'unknown');
  assert.equal(classifyVideoPostReceipt(201,'urn:li:video:123').state,'unknown');
  assert.equal(classifyVideoPostReceipt(403,null).state,'failed');
  for(const status of [200,302,409,429,500])assert.equal(classifyVideoPostReceipt(status,null).state,'unknown');
});

test('little Text preserves reviewed full commentary and intentional standalone hashtags',()=>{
  assert.equal(encodeVideoPostCommentary('Escenora | producción\n\n#Escenora #ProducciónAudiovisual'),'Escenora \\| producción\n\n#Escenora #ProducciónAudiovisual');
  assert.equal(encodeVideoPostCommentary('@[fake](urn:li:person:123) {x} *a* _b_ ~ < > \\'),'\\@\\[fake\\]\\(urn:li:person:123\\) \\{x\\} \\*a\\* \\_b\\_ \\~ \\< \\> \\\\');
  assert.equal(encodeVideoPostCommentary('literal#fragment #tag! #ok'),'literal\\#fragment \\#tag! #ok');
});
