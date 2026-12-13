// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseVideoReviewConfig } from '../src/runtime/video-review-config.ts';
import { assertVideoDbAuthority,VIDEO_DB_ROLES,VIDEO_UNIFIED_DB } from '../src/storage/video-unified-mongo.ts';
import { startPublicConnection } from '../src/runtime/public-connection.ts';
import { readFileSync } from 'node:fs';
test('video review activation config never authorizes publication',()=>{
  const database={drafts:'a'.repeat(64),reviews:'b'.repeat(64)};
  assert.deepEqual(parseVideoReviewConfig({mode:'video-review',database,publicationEnabled:false}).database,database);
  for(const raw of [{mode:'video-review',database,publicationEnabled:true},{mode:'video-review',database:{drafts:database.drafts,reviews:database.drafts},publicationEnabled:false},{mode:'video-review',database,publicationEnabled:false,extra:true}])assert.throws(()=>parseVideoReviewConfig(raw));
  for(const k of ['drafts','reviews'] as const){
    const r=VIDEO_DB_ROLES[k],authInfo={authenticatedUsers:[{user:r.user,db:VIDEO_UNIFIED_DB}],authenticatedUserRoles:[{role:r.role,db:VIDEO_UNIFIED_DB}],authenticatedUserPrivileges:[{resource:{db:VIDEO_UNIFIED_DB,collection:r.collection},actions:[...r.actions]}]};
    assert.doesNotThrow(()=>assertVideoDbAuthority({authInfo},k));
    assert.throws(()=>assertVideoDbAuthority({authInfo:{...authInfo,authenticatedUserPrivileges:[{resource:{db:VIDEO_UNIFIED_DB,collection:r.collection},actions:[...r.actions,'update']}]}},k));
  }
});
test('gateway video review rejects missing prerequisites before reading config',async()=>{
  await assert.rejects(startPublicConnection('/not-used','/not-used',0,'status',false,false,false,false,false,true),/explicit multimedia intake/);
  await assert.rejects(startPublicConnection('/not-used','/not-used',0,'multimedia',true,false,true,true,false,true),/explicit multimedia intake/);
  const s=readFileSync(new URL('../src/runtime/public-connection.ts',import.meta.url),'utf8');
  assert.ok(s.includes("if(videoModule&&isOwnerVideoRoute"));
  assert.ok(s.includes("videoReview=false"));
  assert.ok(s.includes("await videoDb?.close()"));
});
