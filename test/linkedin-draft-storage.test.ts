// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import test from 'node:test';
import assert from 'node:assert/strict';
import type { Collection } from 'mongodb';
import { parseDraftDatabaseUri,expiringDraftStore,assertDraftExpiry,draftIndex,type ExpiringDraft } from '../src/storage/linkedin-draft-storage.ts';
const uri='mongodb://smm_draft_writer:'+'a'.repeat(64)+'@127.0.0.1:27018/smm_owner_drafts';
test('draft storage accepts only fixed dedicated local database and credential syntax',()=>{
  assert.equal(parseDraftDatabaseUri(uri),uri);
  for(const s of [uri+'?authSource=admin',uri.replace('127.0.0.1','localhost'),uri.replace('27018','27017'),uri.replace('smm_owner_drafts','smm_staging_lab'),uri.replace('smm_draft_writer','root'),uri+'\n'])assert.throws(()=>parseDraftDatabaseUri(s));
});
test('draft storage requires exact unconditional TTL index',async()=>{
  let indexes:unknown[]=[{name:draftIndex,key:{purgeAt:1},expireAfterSeconds:0}];
  const c={listIndexes:()=>({toArray:async()=>indexes})} as unknown as Collection<ExpiringDraft>;
  await assertDraftExpiry(c);
  for(const invalid of [{name:draftIndex,key:{purgeAt:1},expireAfterSeconds:60},{name:draftIndex,key:{purgeAt:1},expireAfterSeconds:0,partialFilterExpression:{x:1}},{name:draftIndex,key:{other:1},expireAfterSeconds:0}]){
    indexes=[invalid];await assert.rejects(assertDraftExpiry(c));
  }
});
test('ephemeral draft stores date for TTL, rejects other workspaces and never returns expired data',async()=>{
  let now=1000,doc:ExpiringDraft|undefined;
  const c={insertOne:async(d:ExpiringDraft)=>{doc=structuredClone(d);return {acknowledged:true};},findOne:async()=>doc?structuredClone(doc):null} as unknown as Collection<ExpiringDraft>;
  const s=expiringDraftStore(c,()=>now);
  await assert.rejects(s.createPlanned('other','account','x',now));
  const p=await s.createPlanned('smm-owner-workspace','account','exact',now);
  assert.equal(doc?.purgeAt.getTime(),p.plan.expiresAt);
  assert.equal((await s.read('smm-owner-workspace',p.draftId))?.text,'exact');
  assert.equal(await s.read('other',p.draftId),null);
  now=p.plan.expiresAt;
  assert.equal(await s.read('smm-owner-workspace',p.draftId),null);
  assert.deepEqual(Object.keys(s).sort(),['createPlanned','read']);
});
