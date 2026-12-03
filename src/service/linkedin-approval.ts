// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Internal candidate only. No HTTP route or MCP registration in this change.
import type { Context,Outcome } from './publication-service.ts';
import { publicationPlanHash,type MongoPublicationStore } from '../storage/mongo-publication.ts';
import type { ApprovalLedger,ApprovalBinding } from '../storage/linkedin-approval-ledger.ts';
import type { ClaimedText } from '../providers/linkedin-text.ts';
const workspace='smm-owner-workspace',actor='smm-owner';
const id=(s:string)=>/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(s);
const hash=(s:string)=>/^[a-f0-9]{64}$/.test(s);
const validText=(s:string)=>typeof s==='string'&&!!s.trim()&&Array.from(s).length<=3000&&!/[\p{Cf}\p{Cs}\x00-\x08\x0b-\x1f\x7f-\x9f]/u.test(s);
type Deps={drafts:Pick<MongoPublicationStore,'read'>;ledger:ApprovalLedger;resolveAccount:()=>Promise<string>;submit:(p:ClaimedText)=>Promise<Outcome>;now?:()=>number};
export class LinkedInApprovalService{
  #d:Deps;
  constructor(d:Deps){this.#d=d;}
  #now(){return (this.#d.now??Date.now)();}
  #auth(c:Context,channel:Context['channel']){if(c.actorId!==actor||c.workspaceId!==workspace||c.channel!==channel)throw Error('forbidden');}
  async #snapshot(draftId:string,planId:string){
    if(!id(draftId)||!id(planId))throw Error('invalid id');
    const d=await this.#d.drafts.read(workspace,draftId);
    const p=d?.plans[0];
    const account=await this.#d.resolveAccount();
    if(!d||d._id!==draftId||d.workspaceId!==workspace||d.revision!==1||d.plans.length!==1||!p||p.id!==planId||
      p.revision!==1||p.state!=='planned'||p.visibility!=='PUBLIC'||p.accountId!==account||!/^linkedin-personal:[a-f0-9]{64}$/.test(account)||
      p.text!==d.text||!validText(p.text)||!Number.isSafeInteger(p.expiresAt)||p.expiresAt<=this.#now()||
      !hash(p.hash)||p.hash!==publicationPlanHash(workspace,draftId,p))throw Error('invalid or expired draft');
    const binding:ApprovalBinding={_id:planId,draftId,workspaceId:workspace,accountId:account,hash:p.hash,expiresAt:p.expiresAt,approvedBy:actor};
    const snapshot:ClaimedText=Object.freeze({workspaceId:workspace,accountId:account,text:p.text,visibility:'PUBLIC',expiresAt:p.expiresAt});
    return {binding,snapshot};
  }
  async review(c:Context,draftId:string,planId:string){
    this.#auth(c,'owner-ui');
    const {binding,snapshot}=await this.#snapshot(draftId,planId);
    return {draftId,planId,hash:binding.hash,text:snapshot.text,visibility:snapshot.visibility,account:'linkedin-personal',expiresAt:binding.expiresAt};
  }
  async approve(c:Context,draftId:string,planId:string,approvedHash:string){
    this.#auth(c,'owner-ui');
    const {binding}=await this.#snapshot(draftId,planId);
    if(binding.hash!==approvedHash)throw Error('approval mismatch');
    await this.#d.ledger.approve(binding,this.#now());
    return {draftId,planId,state:'approved',hash:binding.hash,expiresAt:binding.expiresAt};
  }
  async apply(c:Context,draftId:string,planId:string,approvedHash:string){
    this.#auth(c,'mcp');
    const {binding,snapshot}=await this.#snapshot(draftId,planId);
    if(binding.hash!==approvedHash)throw Error('approval mismatch');
    const claim=await this.#d.ledger.claim(binding,this.#now());
    let outcome:Outcome;
    try{
      const result=snapshot.expiresAt<=this.#now()?{state:'failed' as const}:await this.#d.submit(snapshot);
      outcome=result.state==='accepted'&&/^urn:li:(?:share|ugcPost):[0-9]{1,30}$/.test(result.providerId)?
        {state:'accepted',providerId:result.providerId}:result.state==='failed'?{state:'failed'}:{state:'unknown'};
    }catch{outcome={state:'unknown'};}
    try{await this.#d.ledger.finish(binding,claim,outcome,this.#now());}
    catch{return {draftId,planId,state:'unknown',verified:false,reconciliationRequired:true};}
    return {draftId,planId,...outcome,verified:false};
  }
  async receipt(c:Context,draftId:string,planId:string){
    this.#auth(c,'mcp');
    if(!id(draftId)||!id(planId))throw Error('invalid id');
    const p=await this.#d.ledger.read(workspace,draftId,planId);
    if(!p||p.workspaceId!==workspace||p.draftId!==draftId||p._id!==planId||p.approvedBy!==actor)throw Error('not found');
    return {draftId,planId,state:p.state==='approved'&&p.expiresAt<=this.#now()?'expired':p.state,
      providerId:p.providerId??null,verified:false,reconciliationRequired:p.state==='submitting'||p.state==='unknown'};
  }
}
