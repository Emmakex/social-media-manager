// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Append-only review evidence. Not an execution grant. No content or credentials stored.
import type { Collection } from 'mongodb';
import type { VideoReviewEvidence } from '../service/owner-video-review.ts';
export const VIDEO_REVIEW_COLLECTION='video_review_ledger';
const id=(s:unknown):s is string=>typeof s==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(s);
const hex=(s:unknown):s is string=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const pos=(n:unknown):n is number=>typeof n==='number'&&Number.isSafeInteger(n)&&n>0;
const keys=['workspaceId','draftId','planId','accountId','hash','planHash','sha256','byteLength','expiresAt','reviewedAt','reviewedBy','executionEligible'] as const;
function deny():never{throw Error('video review unavailable');}
function parse(v:unknown):VideoReviewEvidence{
  if(!v||typeof v!=='object'||Array.isArray(v)||Object.getPrototypeOf(v)!==Object.prototype)deny();
  const o=v as Record<string,unknown>;
  if(Reflect.ownKeys(o).length!==keys.length||keys.some(k=>!Object.hasOwn(o,k)||!('value' in Object.getOwnPropertyDescriptor(o,k)!)))deny();
  if(o.workspaceId!=='smm-owner-workspace'||o.reviewedBy!=='smm-owner'||!id(o.draftId)||!id(o.planId)||
    typeof o.accountId!=='string'||!/^linkedin-personal:[a-f0-9]{64}$/.test(o.accountId)||
    !hex(o.hash)||!hex(o.planHash)||!hex(o.sha256)||!pos(o.byteLength)||o.byteLength<16||o.byteLength>160*1024*1024||
    !pos(o.reviewedAt)||!pos(o.expiresAt)||o.expiresAt<=o.reviewedAt||o.executionEligible!==false)deny();
  return Object.freeze({workspaceId:o.workspaceId,draftId:o.draftId,planId:o.planId,accountId:o.accountId,hash:o.hash,planHash:o.planHash,
    sha256:o.sha256,byteLength:o.byteLength,expiresAt:o.expiresAt,reviewedAt:o.reviewedAt,reviewedBy:o.reviewedBy,executionEligible:false});
}
export type VideoReviewRecord=Readonly<VideoReviewEvidence & {_id:string;schema:'linkedin-video-review-v1';state:'reviewed'}>;
export interface VideoReviewPort{
  insertOne(record:VideoReviewRecord):Promise<void>;
  findOne(workspaceId:string,draftId:string,planId:string):Promise<VideoReviewRecord|null>;
}
export async function connectVideoReviewPort(c:Collection<VideoReviewRecord>):Promise<VideoReviewPort>{
  if(c.collectionName!==VIDEO_REVIEW_COLLECTION)deny();
  const indexes=await c.listIndexes().toArray();
  const i=indexes.find(x=>x.name==='_id_');
  if(!i||Object.keys(i.key).length!==1||i.key._id!==1||indexes.some(x=>x.expireAfterSeconds!==undefined))deny();
  return {
    async insertOne(record){
      const r=await c.insertOne(record,{writeConcern:{w:'majority',j:true}});
      if(!r.acknowledged)deny();
    },
    findOne:(workspaceId,draftId,planId)=>c.findOne({_id:planId,workspaceId,draftId},{readPreference:'primary',readConcern:{level:'majority'}})
  };
}
export class VideoReviewLedger{
  #port:VideoReviewPort;
  constructor(port:VideoReviewPort){this.#port=port;}
  async record(e:VideoReviewEvidence):Promise<void>{
    const p=parse(e);
    await this.#port.insertOne(Object.freeze({...p,_id:p.planId,schema:'linkedin-video-review-v1',state:'reviewed'}));
  }
  async receipt(workspaceId:string,draftId:string,planId:string){
    if(workspaceId!=='smm-owner-workspace'||!id(draftId)||!id(planId))deny();
    const r=await this.#port.findOne(workspaceId,draftId,planId);
    if(!r||r._id!==planId||r.schema!=='linkedin-video-review-v1'||r.state!=='reviewed')deny();
    const {_id,schema,state,...e}=r;
    const p=parse(e);
    if(p.workspaceId!==workspaceId||p.draftId!==draftId||p.planId!==planId)deny();
    return Object.freeze({draftId,planId,state:'reviewed' as const,hash:p.hash,sha256:p.sha256,byteLength:p.byteLength,
      reviewedAt:p.reviewedAt,expiresAt:p.expiresAt,executionEligible:false as const});
  }
}
