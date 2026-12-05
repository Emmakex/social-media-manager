// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Review-only evidence. No claim, update, delete, execution epoch or provider submission.
// Keep this collection distinct from the production text ledger and from future live image claims.
import type { Collection } from 'mongodb';
import { parseImagePlan,imagePlanHash,type ImagePlan } from '../core/linkedin-image-plan.ts';
export const IMAGE_REVIEW_COLLECTION='image_review_ledger';
const workspace='smm-owner-workspace',actor='smm-owner';
const id=(s:string)=>/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(s);
export type ImageReviewRecord=Readonly<{
  _id:string;draftId:string;workspaceId:string;accountId:string;approvedBy:string;
  hash:string;imageSha256:string;approvedAt:number;expiresAt:number;
  schema:'linkedin-image-review-v1';state:'reviewed';executionEligible:false
}>;
export interface ImageReviewPort{
  insertOne(record:ImageReviewRecord):Promise<void>;
  findOne(workspaceId:string,draftId:string,planId:string):Promise<ImageReviewRecord|null>;
}
export function mongoImageReviewPort(c:Collection<ImageReviewRecord>):ImageReviewPort{
  if(c.collectionName!==IMAGE_REVIEW_COLLECTION)throw Error('dedicated image review collection required');
  return {
    async insertOne(record){
      const r=await c.insertOne(record,{writeConcern:{w:'majority',j:true}});
      if(!r.acknowledged)throw Error('unacknowledged image review');
    },
    findOne:(workspaceId,draftId,planId)=>c.findOne({_id:planId,workspaceId,draftId},{readPreference:'primary',readConcern:{level:'majority'}})
  };
}
// Runtime connection is read-only with respect to schema. Provision separately.
export async function connectImageReviewPort(c:Collection<ImageReviewRecord>):Promise<ImageReviewPort>{
  if(c.collectionName!==IMAGE_REVIEW_COLLECTION)throw Error('dedicated image review collection required');
  const indexes=await c.listIndexes().toArray();
  const idIndex=indexes.find(x=>x.name==='_id_');
  if(!idIndex||Object.keys(idIndex.key).length!==1||idIndex.key._id!==1||
    indexes.some(x=>x.expireAfterSeconds!==undefined))throw Error('invalid review evidence indexes');
  return mongoImageReviewPort(c);
}
export class ImageReviewLedger{
  #port:ImageReviewPort;
  constructor(port:ImageReviewPort){this.#port=port;}
  async record(plan:ImagePlan,approvedHash:string,now:number){
    const p=parseImagePlan(plan);
    if(!Number.isSafeInteger(now)||now<=0||p.expiresAt<=now||imagePlanHash(p)!==approvedHash)throw Error('invalid image approval');
    const record:ImageReviewRecord=Object.freeze({_id:p.planId,draftId:p.draftId,workspaceId:workspace,accountId:p.accountId,
      approvedBy:actor,hash:approvedHash,imageSha256:p.image.sha256,approvedAt:now,expiresAt:p.expiresAt,
      schema:'linkedin-image-review-v1',state:'reviewed',executionEligible:false});
    // Unique _id; no upsert, overwrite or replacement.
    await this.#port.insertOne(record);
    return record;
  }
  async receipt(workspaceId:string,draftId:string,planId:string){
    if(workspaceId!==workspace||!id(draftId)||!id(planId))throw Error('forbidden receipt');
    const r=await this.#port.findOne(workspaceId,draftId,planId);
    if(!r||r._id!==planId||r.draftId!==draftId||r.workspaceId!==workspace||r.approvedBy!==actor||
      r.schema!=='linkedin-image-review-v1'||r.state!=='reviewed'||r.executionEligible!==false||
      !/^[a-f0-9]{64}$/.test(r.hash)||!/^[a-f0-9]{64}$/.test(r.imageSha256)||
      !Number.isSafeInteger(r.approvedAt)||r.approvedAt<=0||!Number.isSafeInteger(r.expiresAt)||r.expiresAt<=r.approvedAt)throw Error('review unavailable');
    return {draftId,planId,state:'reviewed' as const,hash:r.hash,imageSha256:r.imageSha256,
      approvedAt:r.approvedAt,expiresAt:r.expiresAt,executionEligible:false as const};
  }
}
