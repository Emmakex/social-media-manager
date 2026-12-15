// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Unmounted browser review coordinator, for an already uploaded video.
// All ports must be trusted server-side implementations. Use a dedicated video
// review ledger/collection; this evidence is NOT execution authorization.
import { createHash } from 'node:crypto';
import { parseVideoPlan,videoPlanHash } from '../core/linkedin-video-plan.ts';
import { prepareReviewedVideoPostCandidate } from '../runtime/video-reviewed-post-candidate.ts';
import type { OwnerSessionPort } from '../runtime/owner-session.ts';
import type { Context } from './publication-service.ts';
const workspace='smm-owner-workspace',actor='smm-owner';
const id=(s:string)=>/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(s);
const hex=(s:string)=>/^[a-f0-9]{64}$/.test(s);
type Identity=Readonly<{accountId:string;owner:string}>;
type Descriptor=Readonly<{sha256:string;byteLength:number}>;
type Receipt=Readonly<Descriptor & {owner:string;video:string;parts:number}>;
export type VideoReviewEvidence=Readonly<{workspaceId:string;draftId:string;planId:string;accountId:string;hash:string;planHash:string;sha256:string;byteLength:number;expiresAt:number;reviewedAt:number;reviewedBy:string;executionEligible:false}>;
type Deps={
  sessions:Pick<OwnerSessionPort,'authenticated'|'issue'|'consume'>;
  readPlan:(workspaceId:string,draftId:string,planId:string)=>Promise<unknown>;
  resolveIdentity:()=>Promise<Identity>;
  readUploadedReceipt:(owner:string,descriptor:Descriptor)=>Promise<Receipt>;
  recordReview:(e:VideoReviewEvidence)=>Promise<void>;
  now?:()=>number;
};
export class OwnerVideoReviewService{
  #d:Deps;
  constructor(d:Deps){this.#d={...d};}
  #now=()=> (this.#d.now??Date.now)();
  #auth(c:Context,token:string){
    if(c.actorId!==actor||c.workspaceId!==workspace||c.channel!=='owner-ui'||!this.#d.sessions.authenticated(token))throw Error('forbidden video review');
  }
  async #snapshot(c:Context,token:string,draftId:string,planId:string){
    this.#auth(c,token);
    if(!id(draftId)||!id(planId))throw Error('invalid review ids');
    const p=parseVideoPlan(await this.#d.readPlan(workspace,draftId,planId));
    if(p.draftId!==draftId||p.planId!==planId||p.expiresAt<=this.#now())throw Error('invalid review plan');
    const i=Object.freeze({...await this.#d.resolveIdentity()});
    const receipt=Object.freeze({...await this.#d.readUploadedReceipt(i.owner,p.video)});
    const planHash=videoPlanHash(p);
    const current=await this.#d.resolveIdentity();
    if(current.accountId!==i.accountId||current.owner!==i.owner)throw Error('identity changed');
    this.#auth(c,token);
    const candidate=prepareReviewedVideoPostCandidate(p,planHash,i,receipt,this.#now());
    // Distinct domain, bind provider asset and exact wire body, not just human text.
    const hash=createHash('sha256').update(JSON.stringify(['owner-video-review-v1',planHash,candidate.body,receipt.parts,candidate.providerVersion])).digest('hex');
    return {p,planHash,hash};
  }
  async review(c:Context,token:string,draftId:string,planId:string){
    const {p,hash}=await this.#snapshot(c,token,draftId,planId);
    const csrf=this.#d.sessions.issue(token,{draftId,planId,hash,expiresAt:p.expiresAt});
    return Object.freeze({draftId,planId,hash,csrf,title:p.title,text:p.text,visibility:p.visibility,account:'linkedin-personal' as const,
      video:p.video,expiresAt:p.expiresAt,publicationEnabled:false as const});
  }
  // Read-only preview descriptor. Does not issue or consume an approval challenge.
  async previewDescriptor(c:Context,token:string,draftId:string,planId:string,reviewHash:string){
    const {p,hash}=await this.#snapshot(c,token,draftId,planId);
    if(hash!==reviewHash)throw Error('video preview binding mismatch');
    return Object.freeze({video:p.video,expiresAt:p.expiresAt});
  }
  async approve(c:Context,token:string,draftId:string,planId:string,hash:string,csrf:string,confirm:string){
    this.#auth(c,token);
    if(confirm!=='yes'||!hex(hash)||!hex(csrf))throw Error('explicit confirmation required');
    const {p,planHash,hash:current}=await this.#snapshot(c,token,draftId,planId);
    const now=this.#now();
    if(!Number.isSafeInteger(now)||now<=0||p.expiresAt<=now||current!==hash||
       !this.#d.sessions.consume(token,csrf,{draftId,planId,hash}))throw Error('invalid review challenge');
    await this.#d.recordReview(Object.freeze({workspaceId:workspace,draftId,planId,accountId:p.accountId,hash,planHash,
      sha256:p.video.sha256,byteLength:p.video.byteLength,expiresAt:p.expiresAt,reviewedAt:now,reviewedBy:actor,executionEligible:false}));
    return Object.freeze({draftId,planId,hash,state:'reviewed' as const,executionEligible:false as const});
  }
}
