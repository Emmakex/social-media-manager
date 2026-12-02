// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { PublicationCore } from '../src/core/publication.ts';
import { MockProvider } from '../src/providers/mock.ts';

function fixture() {
  let now = 1000;
  const provider = new MockProvider();
  const core = new PublicationCore({
    members: [
      { workspaceId: 'a', actorId: 'owner', role: 'owner' },
      { workspaceId: 'a', actorId: 'editor', role: 'editor' },
      { workspaceId: 'b', actorId: 'other', role: 'owner' }
    ],
    accounts: [
      { id: 'a1', workspaceId: 'a', provider: 'mock', label: 'Synthetic account A' },
      { id: 'b1', workspaceId: 'b', provider: 'mock', label: 'Synthetic account B' }
    ],
    adapter: provider, now: () => now
  });
  const draft = core.createDraft('editor','a','Synthetic test post');
  const plan = core.planPublish('editor','a',draft.id,'a1');
  return { core, provider, draft, plan, advance: (ms: number) => { now += ms; } };
}

test('approved exact content is accepted once; acceptance is not verification', async () => {
  const {core,provider,plan} = fixture();
  core.approve('owner','a',plan.id,plan.hash);
  const receipt = await core.apply('owner','a',plan.id,plan.hash);
  assert.equal(receipt.state,'accepted');
  assert.equal(receipt.verified,false);
  assert.deepEqual(core.getReceipt('editor','a',plan.id),receipt);
  await assert.rejects(core.apply('owner','a',plan.id,plan.hash));
  assert.equal(provider.calls,1);
});

test('rejects unapproved execution, editor approval and spoofed hash', async () => {
  const {core,provider,plan} = fixture();
  await assert.rejects(core.apply('owner','a',plan.id,plan.hash));
  assert.throws(() => core.approve('editor','a',plan.id,plan.hash));
  assert.throws(() => core.approve('owner','a',plan.id,'wrong'));
  assert.equal(provider.calls,0);
});

test('workspace isolation covers accounts, drafts, plans and receipts', async () => {
  const {core,provider,draft,plan} = fixture();
  assert.deepEqual(core.listAccounts('other','b').map(a=>a.id),['b1']);
  assert.throws(() => core.listAccounts('other','a'));
  assert.throws(() => core.planPublish('editor','a',draft.id,'b1'));
  assert.throws(() => core.reviseDraft('other','b',draft.id,'spoof'));
  assert.throws(() => core.preview('other','b',plan.id));
  assert.throws(() => core.approve('other','b',plan.id,plan.hash));
  assert.throws(() => core.getReceipt('other','b',plan.id));
  await assert.rejects(core.apply('other','b',plan.id,plan.hash));
  assert.equal(provider.calls,0);
});

test('returned snapshots cannot mutate stored content', () => {
  const {core,plan} = fixture();
  plan.snapshot.text = 'tampered';
  assert.equal(core.preview('owner','a',plan.id).snapshot.text,'Synthetic test post');
});

test('revision invalidates an already approved plan', async () => {
  const {core,provider,draft,plan} = fixture();
  core.approve('owner','a',plan.id,plan.hash);
  core.reviseDraft('editor','a',draft.id,'new text');
  await assert.rejects(core.apply('owner','a',plan.id,plan.hash),/stale draft/);
  assert.equal(core.preview('owner','a',plan.id).state,'cancelled');
  assert.equal(provider.calls,0);
});

test('expired plan cannot be approved or applied', async () => {
  const f = fixture();
  f.advance(900000);
  assert.throws(() => f.core.approve('owner','a',f.plan.id,f.plan.hash),/expired/);
  const g = fixture();
  g.core.approve('owner','a',g.plan.id,g.plan.hash);
  g.advance(900000);
  await assert.rejects(g.core.apply('owner','a',g.plan.id,g.plan.hash),/expired/);
  assert.equal(g.provider.calls,0);
});

test('concurrent apply for one plan invokes provider only once', async () => {
  const {core,provider,plan} = fixture();
  core.approve('owner','a',plan.id,plan.hash);
  const results = await Promise.allSettled([core.apply('owner','a',plan.id,plan.hash),core.apply('owner','a',plan.id,plan.hash)]);
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
  assert.equal(provider.calls,1);
});

test('ambiguous error is recorded as unknown; never automatically retries', async () => {
  const {core,provider,plan} = fixture();
  provider.mode = 'throw';
  core.approve('owner','a',plan.id,plan.hash);
  assert.equal((await core.apply('owner','a',plan.id,plan.hash)).state,'unknown');
  await assert.rejects(core.apply('owner','a',plan.id,plan.hash));
  assert.equal(provider.calls,1);
});

test('definite rejection is recorded and terminal', async () => {
  const {core,provider,plan} = fixture();
  provider.mode = 'failed';
  core.approve('owner','a',plan.id,plan.hash);
  assert.equal((await core.apply('owner','a',plan.id,plan.hash)).state,'failed');
  await assert.rejects(core.apply('owner','a',plan.id,plan.hash));
  assert.equal(provider.calls,1);
});

test('invalid content is rejected before planning', () => {
  const {core} = fixture();
  assert.throws(()=>core.createDraft('owner','a','   '));
  assert.throws(()=>core.createDraft('owner','a','x'.repeat(3001)));
});
