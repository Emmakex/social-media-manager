// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { MongoPublicationStore } from '../src/storage/mongo-publication.ts';
import type { Aggregate, CollectionPort } from '../src/storage/mongo-publication.ts';
type Query = Record<string, any>;
// Minimal deterministic simulator for the query shapes used here; NOT MongoDB.
class FakeCollection implements CollectionPort {
  docs = new Map<string,Aggregate>();
  async insertOne(d: Aggregate) { this.docs.set(d._id,structuredClone(d)); }
  async findOne(f: Query) { const d = this.docs.get(f._id); return d?.workspaceId === f.workspaceId ? structuredClone(d!) : null; }
  async updateOne(f: Query,u: Query) {
    const d = this.docs.get(f._id);
    if (!d || d.workspaceId !== f.workspaceId || (f.revision !== undefined && d.revision !== f.revision) || (f['plans.99'] && d.plans.length >= 100)) return {modifiedCount:0};
    const e = f.plans?.$elemMatch;
    const p = e && d.plans.find(x=>Object.entries(e).every(([k,v]:[string,any])=>v && typeof v === 'object' && '$gt' in v ? (x as any)[k] > v.$gt : (x as any)[k] === v));
    if (e && !p) return {modifiedCount:0};
    for (const [k,v] of Object.entries(u.$set ?? {})) {
      if (k.startsWith('plans.$.')) (p as any)[k.slice(8)] = v;
      else (d as any)[k] = v;
    }
    if (u.$inc) d.revision += u.$inc.revision;
    if (u.$push) d.plans.push(structuredClone(u.$push.plans));
    return {modifiedCount:1};
  }
}
async function fixture() {
  const db = new FakeCollection(); const s = new MongoPublicationStore(db);
  const d = await s.create('a','synthetic text'); const p = await s.plan('a',d._id,'mock-account',1000);
  return {db,s,d,p};
}
test('persistent contract: approval and claim survive store recreation; concurrent claims are exclusive', async()=>{
  const {db,s,d,p} = await fixture(); await s.approve('a',d._id,p,'owner',1001);
  const other = new MongoPublicationStore(db);
  const results = await Promise.allSettled([s.claim('a',d._id,p,'owner',1002),other.claim('a',d._id,p,'owner',1002)]);
  assert.equal(results.filter(x=>x.status==='fulfilled').length,1);
  const claim = (await other.read('a',d._id))!.plans[0].claimId!;
  await other.finish('a',d._id,p.id,claim,{state:'accepted',providerId:'mock:1'},1003);
  assert.equal((await s.read('a',d._id))!.plans[0].state,'accepted');
  await assert.rejects(s.claim('a',d._id,p,'owner',1004));
});
test('revision, expiry, integrity and workspace constrain transitions', async()=>{
  const {s,d,p} = await fixture();
  await assert.rejects(s.approve('a',d._id,{...p,text:'tampered'},'owner',1001));
  await assert.rejects(s.approve('b',d._id,p,'owner',1001));
  await assert.rejects(s.approve('a',d._id,p,'owner',p.expiresAt));
  await s.approve('a',d._id,p,'owner',1001);
  await assert.rejects(s.claim('a',d._id,p,'other',1002));
  await s.revise('a',d._id,1,'revised');
  await assert.rejects(s.claim('a',d._id,p,'owner',1002));
  await assert.rejects(s.revise('a',d._id,1,'stale'));
  assert.equal(await s.read('b',d._id),null);
});
test('ambiguous outcome is terminal and receipt requires correct claim', async()=>{
  const {s,d,p} = await fixture(); await s.approve('a',d._id,p,'owner',1001);
  const claim = await s.claim('a',d._id,p,'owner',1002);
  await assert.rejects(s.finish('a',d._id,p.id,'wrong',{state:'unknown'},1003));
  await s.finish('a',d._id,p.id,claim,{state:'unknown'},1003);
  await assert.rejects(s.finish('a',d._id,p.id,claim,{state:'accepted',providerId:'mock:1'},1004));
  await assert.rejects(s.claim('a',d._id,p,'owner',1004));
});
test('claim receipt still records after draft revision; empty accepted receipt rejected', async()=>{
  const {s,d,p} = await fixture(); await s.approve('a',d._id,p,'owner',1001);
  const claim = await s.claim('a',d._id,p,'owner',1002);
  await s.revise('a',d._id,1,'revised');
  await assert.rejects(s.finish('a',d._id,p.id,claim,{state:'accepted',providerId:''},1003));
  await s.finish('a',d._id,p.id,claim,{state:'accepted',providerId:'mock:2'},1004);
  assert.equal((await s.read('a',d._id))!.plans[0].providerId,'mock:2');
});
test('plan history is bounded and invalid text rejected', async()=>{
  const {s,d} = await fixture();
  await assert.rejects(s.create('a',' '));
  for(let i=1;i<100;i++) await s.plan('a',d._id,'mock-account',1000);
  await assert.rejects(s.plan('a',d._id,'mock-account',1000));
  assert.equal((await s.read('a',d._id))!.plans.length,100);
});
