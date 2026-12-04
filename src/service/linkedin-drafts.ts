// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Real-account draft/preview only. No submit, approve, provider fetch or credential exposure.
import type { Context } from './publication-service.ts';
import { publicationPlanHash, type MongoPublicationStore, type StoredPlan } from '../storage/mongo-publication.ts';
const workspace='smm-owner-workspace',actor='smm-owner';
const validId=(s:string)=>/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(s);
const validText=(s:string)=>typeof s==='string'&&!!s.trim()&&Array.from(s).length<=3000&&!/[\p{Cf}\p{Cs}\x00-\x08\x0b-\x1f\x7f-\x9f]/u.test(s);
type Dependencies={store:Pick<MongoPublicationStore,'createPlanned'|'read'>;resolveAccount:()=>Promise<string>;now?:()=>number;ownerReview?:boolean;publicationEnabled?:boolean};
export class LinkedInDraftService {
  #deps:Dependencies;
  constructor(deps:Dependencies){this.#deps=deps;}
  #check(c:Context){if(c.actorId!==actor||c.workspaceId!==workspace||c.channel!=='mcp')throw Error('forbidden');}
  #now(){return (this.#deps.now??Date.now)();}
  async #account(){const id=await this.#deps.resolveAccount();if(!/^linkedin-personal:[a-f0-9]{64}$/.test(id))throw Error('account unavailable');return id;}
  #view(draftId:string,p:StoredPlan){
    if(!validId(draftId)||!validId(p.id)||!validText(p.text)||p.visibility!=='PUBLIC'||p.revision!==1||p.state!=='planned'||
      !Number.isSafeInteger(p.expiresAt)||p.hash!==publicationPlanHash(workspace,draftId,p))throw Error('invalid plan');
    return {draftId,planId:p.id,account:'linkedin-personal',text:p.text,visibility:p.visibility,expiresAt:p.expiresAt,hash:p.hash,
      state:p.expiresAt<=this.#now()?'expired':'planned',publicationEnabled:this.#deps.publicationEnabled===true,approvalRequired:true,
      ...(this.#deps.ownerReview?{approvalUrl:'https://social.kairoseth.com/owner/review?draftId='+draftId+'&planId='+p.id}:{})};
  }
  async create(c:Context,text:string){
    this.#check(c);if(!validText(text))throw Error('invalid text');
    const account=await this.#account();
    const {draftId,plan}=await this.#deps.store.createPlanned(workspace,account,text,this.#now());
    if(plan.accountId!==account||plan.text!==text)throw Error('invalid stored plan');
    return this.#view(draftId,plan);
  }
  async preview(c:Context,draftId:string,planId:string){
    this.#check(c);if(!validId(draftId)||!validId(planId))throw Error('invalid id');
    const d=await this.#deps.store.read(workspace,draftId);
    const p=d?.plans.find(x=>x.id===planId);
    if(!d||d._id!==draftId||d.workspaceId!==workspace||d.revision!==1||!p||d.text!==p.text||p.accountId!==await this.#account())throw Error('not found');
    return this.#view(draftId,p);
  }
}
