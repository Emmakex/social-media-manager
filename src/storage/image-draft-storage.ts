// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Review-only immutable drafts; separate from both text drafts and durable approval ledgers.
import type { Collection } from 'mongodb';
import { parseImagePlan,imagePlanHash,type ImagePlan } from '../core/linkedin-image-plan.ts';
export const IMAGE_DRAFT_COLLECTION='image_draft_previews',IMAGE_DRAFT_TTL_INDEX='image_draft_expiry_v1',IMAGE_DRAFT_TTL_MS=900000;
const workspace='smm-owner-workspace';
const id=(s:string)=>/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(s);
export type ImageDraftRecord={_id:string;workspaceId:string;plan:ImagePlan;hash:string;createdAt:number;purgeAt:Date;schema:'image-draft-review-v1';executionEligible:false};
export interface ImageDraftPort{
  insertOne(record:ImageDraftRecord):Promise<void>;
  findOne(workspaceId:string,draftId:string,now:number):Promise<ImageDraftRecord|null>;
}
function clock(n:number){if(!Number.isSafeInteger(n)||n<=0||n>8640000000000000)throw Error('invalid clock');return n;}
export async function connectImageDraftPort(c:Collection<ImageDraftRecord>):Promise<ImageDraftPort>{
  if(c.collectionName!==IMAGE_DRAFT_COLLECTION)throw Error('dedicated image draft collection required');
  const indexes=await c.listIndexes().toArray();
  const i=indexes.find(x=>x.name===IMAGE_DRAFT_TTL_INDEX);
  if(!i||Object.keys(i.key).length!==1||i.key.purgeAt!==1||i.expireAfterSeconds!==0||i.partialFilterExpression||i.sparse)throw Error('required image draft TTL missing or invalid');
  if(indexes.some(x=>x.name!==IMAGE_DRAFT_TTL_INDEX&&x.expireAfterSeconds!==undefined))throw Error('unexpected additional image draft TTL');
  return {
    async insertOne(record){
      const r=await c.insertOne(record,{writeConcern:{w:'majority',j:true}});
      if(!r.acknowledged)throw Error('unacknowledged image draft');
    },
    findOne:(workspaceId,draftId,now)=>c.findOne({_id:draftId,workspaceId,purgeAt:{$gt:new Date(clock(now))}},
      {readPreference:'primary',readConcern:{level:'majority'}})
  };
}
export class ImageDraftStore{
  #port:ImageDraftPort;
  #now:()=>number;
  constructor(port:ImageDraftPort,now=Date.now){this.#port=port;this.#now=now;}
  async create(raw:unknown){
    const p=parseImagePlan(raw),createdAt=clock(this.#now());
    if(p.expiresAt<=createdAt||p.expiresAt-createdAt>IMAGE_DRAFT_TTL_MS||p.expiresAt>8640000000000000)throw Error('invalid draft expiry');
    const record:ImageDraftRecord={_id:p.draftId,workspaceId:workspace,plan:p,hash:imagePlanHash(p),createdAt,
      purgeAt:new Date(p.expiresAt),schema:'image-draft-review-v1',executionEligible:false};
    await this.#port.insertOne(record);
    if(p.expiresAt<=clock(this.#now()))throw Error('expired draft');
    return p;
  }
  async read(workspaceId:string,draftId:string,planId:string):Promise<ImagePlan|null>{
    if(workspaceId!==workspace||!id(draftId)||!id(planId))return null;
    const r=await this.#port.findOne(workspace,draftId,clock(this.#now()));
    if(!r||r._id!==draftId||r.workspaceId!==workspace||r.schema!=='image-draft-review-v1'||r.executionEligible!==false)return null;
    const p=parseImagePlan(r.plan);
    if(p.draftId!==draftId||p.planId!==planId||p.workspaceId!==workspace||r.hash!==imagePlanHash(p)||
      !(r.purgeAt instanceof Date)||r.purgeAt.getTime()!==p.expiresAt||p.expiresAt<=clock(this.#now())||
      !Number.isSafeInteger(r.createdAt)||r.createdAt<=0||r.createdAt>=p.expiresAt||p.expiresAt-r.createdAt>IMAGE_DRAFT_TTL_MS)return null;
    return p;
  }
}
