// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Internal storage boundary. Caller MUST authenticate and authorize the actor.
import { createHash, randomUUID } from 'node:crypto';

type Query = Record<string, unknown>;
type State = 'planned' | 'approved' | 'submitting' | 'accepted' | 'failed' | 'unknown';
export type StoredPlan = { id: string; accountId: string; revision: number; text: string; visibility: 'PUBLIC'; expiresAt: number; hash: string; state: State; approver?: string; claimId?: string; submittedAt?: number; providerId?: string; completedAt?: number };
export type Aggregate = { _id: string; workspaceId: string; revision: number; text: string; plans: StoredPlan[] };
export interface CollectionPort {
  insertOne(doc: Aggregate): Promise<unknown>;
  findOne(filter: Query): Promise<Aggregate | null>;
  updateOne(filter: Query, update: Query): Promise<{ modifiedCount: number }>;
}
function textCheck(text: string) {
  if (typeof text !== 'string' || !text.trim() || Array.from(text).length > 3000) throw new Error('invalid text');
}
export function publicationPlanHash(workspace: string, draft: string, p: Omit<StoredPlan, 'hash' | 'state'>) {
  return createHash('sha256').update(JSON.stringify([workspace,draft,p.id,p.accountId,p.revision,p.text,p.visibility,p.expiresAt])).digest('hex');
}
export class MongoPublicationStore {
  #collection: CollectionPort;
  constructor(collection: CollectionPort) { this.#collection = collection; }
  async create(workspace: string, text: string): Promise<Aggregate> {
    textCheck(text);
    const doc: Aggregate = { _id: randomUUID(), workspaceId: workspace, revision: 1, text, plans: [] };
    await this.#collection.insertOne(doc);
    return doc;
  }
  // Insert a single immutable draft/preview atomically. Use a dedicated real-account collection.
  async createPlanned(workspace: string, accountId: string, text: string, now: number) {
    textCheck(text);
    const draftId = randomUUID();
    const fields = { id: randomUUID(), accountId, revision: 1, text, visibility: 'PUBLIC' as const, expiresAt: now + 900000 };
    const plan: StoredPlan = {...fields, hash: publicationPlanHash(workspace,draftId,fields), state:'planned'};
    await this.#collection.insertOne({_id:draftId,workspaceId:workspace,revision:1,text,plans:[plan]});
    return {draftId,plan};
  }
  async read(workspace: string, draft: string) {
    return this.#collection.findOne({ _id: draft, workspaceId: workspace });
  }
  async revise(workspace: string, draft: string, revision: number, text: string) {
    textCheck(text);
    return this.#write({ _id: draft, workspaceId: workspace, revision }, { $set: { text }, $inc: { revision: 1 } });
  }
  // Account ownership/entitlement must be checked by the authorized service before calling.
  async plan(workspace: string, draft: string, accountId: string, now: number): Promise<StoredPlan> {
    const d = await this.read(workspace, draft);
    if (!d) throw new Error('not found');
    const fields = { id: randomUUID(), accountId, revision: d.revision, text: d.text, visibility: 'PUBLIC' as const, expiresAt: now + 900000 };
    const p: StoredPlan = { ...fields, hash: publicationPlanHash(workspace, draft, fields), state: 'planned' };
    await this.#write({ _id: draft, workspaceId: workspace, revision: d.revision, 'plans.99': { $exists: false } }, { $push: { plans: p } });
    return p;
  }
  async approve(workspace: string, draft: string, p: StoredPlan, owner: string, now: number) {
    this.#integrity(workspace,draft,p);
    return this.#transition(workspace,draft,{ id:p.id, hash:p.hash, state:'planned', revision:p.revision, expiresAt:{ $gt:now } }, { state:'approved', approver:owner },p.revision);
  }
  async claim(workspace: string, draft: string, p: StoredPlan, owner: string, now: number): Promise<string> {
    this.#integrity(workspace,draft,p);
    const claimId = randomUUID();
    await this.#transition(workspace,draft,{ id:p.id, hash:p.hash, state:'approved', revision:p.revision, approver:owner, expiresAt:{ $gt:now } },{state:'submitting',claimId,submittedAt:now},p.revision);
    return claimId;
  }
  async finish(workspace: string, draft: string, planId: string, claimId: string, outcome: {state:'accepted';providerId:string}|{state:'failed'|'unknown'}, now: number) {
    if (!['accepted','failed','unknown'].includes(outcome.state)) throw new Error('invalid outcome');
    if (outcome.state === 'accepted' && (typeof outcome.providerId !== 'string' || !outcome.providerId.trim())) throw new Error('missing provider receipt');
    const fields = outcome.state === 'accepted' ? {state:outcome.state,providerId:outcome.providerId,completedAt:now} : {state:outcome.state,completedAt:now};
    return this.#transition(workspace,draft,{id:planId,state:'submitting',claimId},fields);
  }
  #integrity(workspace: string, draft: string, p: StoredPlan) {
    if (publicationPlanHash(workspace,draft,p) !== p.hash) throw new Error('integrity failure');
  }
  async #transition(workspace: string, draft: string, plan: Query, fields: Query, revision?: number) {
    const filter: Query = { _id:draft, workspaceId:workspace, plans:{ $elemMatch:plan } };
    if (revision !== undefined) filter.revision = revision;
    return this.#write(filter,{ $set:Object.fromEntries(Object.entries(fields).map(([k,v])=>['plans.$.'+k,v])) });
  }
  async #write(filter: Query, update: Query) {
    const r = await this.#collection.updateOne(filter,update);
    if (r.modifiedCount !== 1) throw new Error('conflict or not found');
  }
}
