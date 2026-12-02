// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// In-memory reference domain model. NOT a production persistence or auth boundary.
import { createHash, randomUUID } from 'node:crypto';

export type Membership = { workspaceId: string; actorId: string; role: 'owner' | 'editor' };
export type Account = { id: string; workspaceId: string; provider: 'mock'; label: string };
export type Draft = { id: string; workspaceId: string; text: string; revision: number };
export type Snapshot = { workspaceId: string; accountId: string; draftId: string; revision: number; text: string; visibility: 'PUBLIC'; expiresAt: number };
export type Plan = { id: string; snapshot: Snapshot; hash: string; state: 'planned' | 'approved' | 'submitting' | 'accepted' | 'failed' | 'unknown' | 'expired' | 'cancelled'; approver?: string };
export type Outcome = { state: 'accepted'; providerId: string } | { state: 'failed' | 'unknown' };
export type Receipt = Outcome & { planId: string; verified: false };
export type MockAdapter = { submit(snapshot: Readonly<Snapshot>): Promise<Outcome> };

function digest(s: Snapshot): string {
  return createHash('sha256').update(JSON.stringify([s.workspaceId,s.accountId,s.draftId,s.revision,s.text,s.visibility,s.expiresAt])).digest('hex');
}
function requireText(text: string): void {
  if (typeof text !== 'string' || !text.trim() || Array.from(text).length > 3000) throw new Error('invalid text');
}

export class PublicationCore {
  #members: Membership[];
  #accounts: Map<string, Account>;
  #drafts = new Map<string, Draft>();
  #plans = new Map<string, Plan>();
  #receipts = new Map<string, Receipt>();
  #adapter: MockAdapter;
  #now: () => number;

  constructor(options: { members: Membership[]; accounts: Account[]; adapter: MockAdapter; now?: () => number }) {
    this.#members = structuredClone(options.members);
    this.#accounts = new Map(options.accounts.map(a => [a.id, structuredClone(a)]));
    if (this.#accounts.size !== options.accounts.length || options.accounts.some(a => a.provider !== 'mock')) throw new Error('invalid mock accounts');
    this.#adapter = options.adapter;
    this.#now = options.now ?? Date.now;
  }

  #authorize(actor: string, workspace: string, owner = false): void {
    if (!this.#members.some(m => m.actorId === actor && m.workspaceId === workspace && (!owner || m.role === 'owner'))) throw new Error('forbidden');
  }

  #plan(actor: string, workspace: string, id: string, owner = false): Plan {
    this.#authorize(actor, workspace, owner);
    const p = this.#plans.get(id);
    if (!p || p.snapshot.workspaceId !== workspace) throw new Error('not found');
    return p;
  }

  #fresh(p: Plan): void {
    if (this.#now() >= p.snapshot.expiresAt) {
      p.state = 'expired';
      throw new Error('expired');
    }
    const d = this.#drafts.get(p.snapshot.draftId);
    if (!d || d.revision !== p.snapshot.revision) {
      p.state = 'cancelled';
      throw new Error('stale draft');
    }
    if (digest(p.snapshot) !== p.hash) throw new Error('integrity failure');
  }

  listAccounts(actor: string, workspace: string): Account[] {
    this.#authorize(actor, workspace);
    return structuredClone([...this.#accounts.values()].filter(a => a.workspaceId === workspace));
  }

  createDraft(actor: string, workspace: string, text: string): Draft {
    this.#authorize(actor, workspace);
    requireText(text);
    const d: Draft = { id: randomUUID(), workspaceId: workspace, text, revision: 1 };
    this.#drafts.set(d.id, d);
    return structuredClone(d);
  }

  reviseDraft(actor: string, workspace: string, id: string, text: string): Draft {
    this.#authorize(actor, workspace);
    requireText(text);
    const d = this.#drafts.get(id);
    if (!d || d.workspaceId !== workspace) throw new Error('not found');
    d.text = text;
    d.revision++;
    return structuredClone(d);
  }

  planPublish(actor: string, workspace: string, draftId: string, accountId: string): Plan {
    this.#authorize(actor, workspace);
    const d = this.#drafts.get(draftId);
    const a = this.#accounts.get(accountId);
    if (!d || !a || d.workspaceId !== workspace || a.workspaceId !== workspace) throw new Error('not found');
    const snapshot: Snapshot = { workspaceId: workspace, accountId, draftId, revision: d.revision, text: d.text, visibility: 'PUBLIC', expiresAt: this.#now() + 15 * 60_000 };
    const plan: Plan = { id: randomUUID(), snapshot, hash: digest(snapshot), state: 'planned' };
    this.#plans.set(plan.id, plan);
    return structuredClone(plan);
  }

  preview(actor: string, workspace: string, id: string): Plan {
    return structuredClone(this.#plan(actor, workspace, id));
  }

  // This method belongs to a future separately authenticated owner approval UI.
  // Never expose it as a model-callable MCP tool or accept an approved=true flag.
  approve(actor: string, workspace: string, id: string, hash: string): Plan {
    const p = this.#plan(actor, workspace, id, true);
    if (p.state !== 'planned' || hash !== p.hash) throw new Error('invalid approval');
    this.#fresh(p);
    p.approver = actor;
    p.state = 'approved';
    return structuredClone(p);
  }

  async apply(actor: string, workspace: string, id: string, hash: string): Promise<Receipt> {
    const p = this.#plan(actor, workspace, id, true);
    if (p.state !== 'approved' || p.approver !== actor || p.hash !== hash) throw new Error('not approved or already submitted');
    this.#fresh(p);
    // Single-process reference only: a durable atomic claim must replace this before live writes.
    p.state = 'submitting';
    let outcome: Outcome;
    try {
      const result = await this.#adapter.submit(Object.freeze(structuredClone(p.snapshot)));
      outcome = result?.state === 'accepted' && typeof result.providerId === 'string' && result.providerId.trim()
        ? { state: 'accepted', providerId: result.providerId }
        : result?.state === 'failed' ? { state: 'failed' } : { state: 'unknown' };
    } catch {
      outcome = { state: 'unknown' };
    }
    p.state = outcome.state;
    const receipt: Receipt = { ...outcome, planId: id, verified: false };
    this.#receipts.set(id, receipt);
    return structuredClone(receipt);
  }

  getReceipt(actor: string, workspace: string, id: string): Receipt | null {
    this.#plan(actor, workspace, id);
    return structuredClone(this.#receipts.get(id) ?? null);
  }
}
