// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Offline owner-session coordinator. No HTTP registration or publishing capability.
// Context and token must come from an authenticated server-owned browser session.
import { loadOwnerImageReview,renderOwnerImageReview } from '../runtime/owner-image-review.ts';
import type { OwnerSessions } from '../runtime/owner-session.ts';
import type { PrivateImageStore } from '../storage/private-image-store.ts';
import type { ImageReviewLedger } from '../storage/image-review-ledger.ts';
import type { Context } from './publication-service.ts';
const workspace='smm-owner-workspace',actor='smm-owner';
const id=(s:string)=>/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(s);
const hex=(s:string)=>/^[a-f0-9]{64}$/.test(s);
type Deps={
  sessions:Pick<OwnerSessions,'authenticated'|'issue'|'consume'>;
  readPlan:(workspaceId:string,draftId:string,planId:string)=>Promise<unknown>;
  resolveAccount:()=>Promise<string>;
  assets:Pick<PrivateImageStore,'read'>;
  ledger:Pick<ImageReviewLedger,'record'|'receipt'>;
  now?:()=>number;
};
export class OwnerImageApprovalService{
  #deps:Deps;
  constructor(deps:Deps){this.#deps=deps;}
  #now=()=> (this.#deps.now??Date.now)();
  #authorize(c:Context,channel:Context['channel']){
    if(c.actorId!==actor||c.workspaceId!==workspace||c.channel!==channel)throw Error('forbidden');
  }
  async #snapshot(c:Context,token:string,draftId:string,planId:string){
    this.#authorize(c,'owner-ui');
    if(!id(draftId)||!id(planId)||!this.#deps.sessions.authenticated(token))throw Error('invalid review session');
    const raw=await this.#deps.readPlan(workspace,draftId,planId);
    const account=await this.#deps.resolveAccount();
    const r=await loadOwnerImageReview(c,raw,account,this.#deps.assets,this.#now);
    if(r.plan.draftId!==draftId||r.plan.planId!==planId||!this.#deps.sessions.authenticated(token))throw Error('review binding mismatch');
    return r;
  }
  async review(c:Context,token:string,draftId:string,planId:string){
    const r=await this.#snapshot(c,token,draftId,planId);
    const csrf=this.#deps.sessions.issue(token,{draftId,planId,hash:r.hash,expiresAt:r.plan.expiresAt});
    return renderOwnerImageReview(r,csrf,this.#now());
  }
  async approve(c:Context,token:string,draftId:string,planId:string,hash:string,csrf:string,confirm:string){
    this.#authorize(c,'owner-ui');
    if(confirm!=='yes'||!hex(hash)||!hex(csrf))throw Error('explicit confirmation required');
    const r=await this.#snapshot(c,token,draftId,planId);
    if(r.hash!==hash||!this.#deps.sessions.consume(token,csrf,{draftId,planId,hash}))throw Error('invalid approval challenge');
    await this.#deps.ledger.record(r.plan,hash,this.#now());
    return {draftId,planId,hash,state:'reviewed' as const,executionEligible:false as const};
  }
  async receipt(c:Context,draftId:string,planId:string){
    this.#authorize(c,'mcp');
    return this.#deps.ledger.receipt(workspace,draftId,planId);
  }
}
