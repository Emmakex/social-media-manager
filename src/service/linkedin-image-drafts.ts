// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Offline review-only draft service. No upload endpoint, browser route or MCP registration.
import { randomUUID } from 'node:crypto';
import { parseImagePlan,parseImageDescriptor,imagePlanHash,assertImageBytes,type ImagePlan } from '../core/linkedin-image-plan.ts';
import { IMAGE_DRAFT_TTL_MS,type ImageDraftStore } from '../storage/image-draft-storage.ts';
import type { PrivateImageStore } from '../storage/private-image-store.ts';
import type { Context } from './publication-service.ts';
const workspace='smm-owner-workspace',actor='smm-owner';
const id=(s:string)=>/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(s);
const validText=(s:string)=>typeof s==='string'&&!!s.trim()&&Array.from(s).length<=3000&&!/[\p{Cf}\p{Cs}\x00-\x08\x0b-\x1f\x7f-\x9f]/u.test(s);
type Deps={drafts:Pick<ImageDraftStore,'create'|'read'>;assets:Pick<PrivateImageStore,'read'>;resolveAccount:()=>Promise<string>;now?:()=>number};
export class LinkedInImageDraftService{
  #d:Deps;
  constructor(d:Deps){this.#d=d;}
  #auth(c:Context){if(c.actorId!==actor||c.workspaceId!==workspace||c.channel!=='mcp')throw Error('forbidden');}
  #now(){const n=(this.#d.now??Date.now)();if(!Number.isSafeInteger(n)||n<=0||n>8640000000000000-IMAGE_DRAFT_TTL_MS)throw Error('invalid clock');return n;}
  async #account(){const account=await this.#d.resolveAccount();if(!/^linkedin-personal:[a-f0-9]{64}$/.test(account))throw Error('account unavailable');return account;}
  async #asset(assetId:string){
    const r=await this.#d.assets.read(workspace,assetId),image=parseImageDescriptor(r.meta.image);
    if(r.meta.schema!=='private-image-v1'||r.meta.workspaceId!==workspace||image.assetId!==assetId||
      !Number.isSafeInteger(r.meta.expiresAt)||r.meta.expiresAt<=this.#now())throw Error('asset unavailable');
    assertImageBytes(image,r.bytes);
    return {image,expiresAt:r.meta.expiresAt};
  }
  #view(p:ImagePlan){
    if(p.expiresAt<=this.#now())throw Error('expired draft');
    const {assetId,sha256,byteLength,mime,width,height,altText}=p.image;
    return {draftId:p.draftId,planId:p.planId,account:'linkedin-personal',text:p.text,visibility:p.visibility,expiresAt:p.expiresAt,
      hash:imagePlanHash(p),image:{assetId,sha256,byteLength,mime,width,height,altText},state:'planned' as const,
      approvalRequired:true,executionEligible:false,publicationEnabled:false};
  }
  async create(c:Context,text:string,assetId:string){
    this.#auth(c);
    if(!validText(text)||!id(assetId))throw Error('invalid image draft');
    const accountId=await this.#account(),asset=await this.#asset(assetId);
    const p=parseImagePlan({schema:'linkedin-single-image-v1',workspaceId:workspace,draftId:randomUUID(),planId:randomUUID(),
      accountId,revision:1,text,visibility:'PUBLIC',expiresAt:Math.min(this.#now()+IMAGE_DRAFT_TTL_MS,asset.expiresAt),image:asset.image});
    const saved=parseImagePlan(await this.#d.drafts.create(p));
    if(imagePlanHash(saved)!==imagePlanHash(p))throw Error('stored draft mismatch');
    return this.#view(saved);
  }
  async preview(c:Context,draftId:string,planId:string){
    this.#auth(c);
    if(!id(draftId)||!id(planId))throw Error('invalid draft identifiers');
    const p=parseImagePlan(await this.#d.drafts.read(workspace,draftId,planId));
    if(p.draftId!==draftId||p.planId!==planId||p.accountId!==await this.#account()||p.expiresAt<=this.#now())throw Error('draft unavailable');
    const asset=await this.#asset(p.image.assetId);
    if(asset.expiresAt<p.expiresAt||JSON.stringify(asset.image)!==JSON.stringify(p.image))throw Error('asset binding mismatch');
    return this.#view(p);
  }
}
