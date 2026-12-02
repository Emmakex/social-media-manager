// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import type { MongoPublicationStore, StoredPlan } from '../storage/mongo-publication.ts';

export type Context = Readonly<{ actorId: string; workspaceId: string; channel: 'mcp' | 'owner-ui' }>;
export type Role = 'owner' | 'editor';
export type Account = Readonly<{ id: string; workspaceId: string; provider: 'mock'; enabled: boolean }>;
export type Outcome = {state:'accepted';providerId:string}|{state:'failed'|'unknown'};
type Store = Pick<MongoPublicationStore,'create'|'read'|'plan'|'approve'|'claim'|'finish'>;
type Dependencies = {
  store: Store;
  role: (workspace: string, actor: string) => Promise<Role | null>;
  account: (workspace: string, id: string) => Promise<Account | null>;
  submitMock: (account: Account, snapshot: Readonly<StoredPlan>) => Promise<Outcome>;
  now?: () => number;
};

// Internal service. Context must originate in a verified server session, never tool arguments.
// No transport or identity verification is implemented here. Mock-only by design.
export class PublicationService {
  #deps: Dependencies;
  constructor(deps: Dependencies) { this.#deps = deps; }
  async #authorize(ctx: Context, owner = false) {
    if (!ctx.actorId || !ctx.workspaceId || !['mcp','owner-ui'].includes(ctx.channel)) throw new Error('forbidden');
    const role = await this.#deps.role(ctx.workspaceId,ctx.actorId);
    if (role !== 'owner' && (owner || role !== 'editor')) throw new Error('forbidden');
  }
  async #account(ctx: Context, id: string) {
    const a = await this.#deps.account(ctx.workspaceId,id);
    if (!a || a.id !== id || a.workspaceId !== ctx.workspaceId || a.provider !== 'mock' || !a.enabled) throw new Error('account unavailable');
    return a;
  }
  async #plan(ctx: Context, draftId: string, planId: string) {
    const d = await this.#deps.store.read(ctx.workspaceId,draftId);
    const p = d?.plans.find(x=>x.id===planId);
    if (!d || d.workspaceId !== ctx.workspaceId || !p) throw new Error('not found');
    return p;
  }
  #now() { return (this.#deps.now ?? Date.now)(); }
  async createDraft(ctx: Context, text: string) {
    await this.#authorize(ctx);
    const d = await this.#deps.store.create(ctx.workspaceId,text);
    return {draftId:d._id,revision:d.revision,text:d.text};
  }
  async plan(ctx: Context, draftId: string, accountId: string) {
    await this.#authorize(ctx);
    await this.#account(ctx,accountId);
    const p = await this.#deps.store.plan(ctx.workspaceId,draftId,accountId,this.#now());
    return this.#preview(p);
  }
  async preview(ctx: Context, draftId: string, planId: string) {
    await this.#authorize(ctx);
    return this.#preview(await this.#plan(ctx,draftId,planId));
  }
  #preview(p: StoredPlan) {
    return {planId:p.id,accountId:p.accountId,text:p.text,revision:p.revision,visibility:p.visibility,expiresAt:p.expiresAt,hash:p.hash,state:p.state,simulation:true};
  }
  async approveFromOwnerUi(ctx: Context, draftId: string, planId: string, hash: string) {
    if (ctx.channel !== 'owner-ui') throw new Error('approval requires owner UI');
    await this.#authorize(ctx,true);
    const p = await this.#plan(ctx,draftId,planId);
    if (p.hash !== hash) throw new Error('approval mismatch');
    await this.#account(ctx,p.accountId);
    await this.#deps.store.approve(ctx.workspaceId,draftId,p,ctx.actorId,this.#now());
    return {planId,state:'approved',simulation:true};
  }
  async apply(ctx: Context, draftId: string, planId: string, hash: string) {
    await this.#authorize(ctx,true);
    const p = await this.#plan(ctx,draftId,planId);
    if (p.hash !== hash || p.state !== 'approved' || p.approver !== ctx.actorId) throw new Error('not approved');
    const a = await this.#account(ctx,p.accountId);
    const claim = await this.#deps.store.claim(ctx.workspaceId,draftId,p,ctx.actorId,this.#now());
    let outcome: Outcome;
    try {
      const result = await this.#deps.submitMock(a,Object.freeze(structuredClone(p)));
      outcome = result?.state === 'accepted' && typeof result.providerId === 'string' && result.providerId.startsWith('mock:') && result.providerId.length <= 256
        ? {state:'accepted',providerId:result.providerId} : result?.state === 'failed' ? {state:'failed'} : {state:'unknown'};
    } catch { outcome = {state:'unknown'}; }
    try {
      await this.#deps.store.finish(ctx.workspaceId,draftId,p.id,claim,outcome,this.#now());
    } catch {
      // The persisted claim is deliberately not released. Reconcile manually.
      return {planId,state:'unknown',verified:false,simulation:true,reconciliationRequired:true};
    }
    return {planId,...outcome,verified:false,simulation:true};
  }
  async receipt(ctx: Context, draftId: string, planId: string) {
    await this.#authorize(ctx);
    const p = await this.#plan(ctx,draftId,planId);
    return {planId,state:p.state,providerId:p.providerId ?? null,verified:false,simulation:true};
  }
}
