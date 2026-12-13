// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Review-only immutable drafts; separate from text/image drafts and durable review ledgers. Trusted creation only.
import type { Collection } from 'mongodb';
import { parseVideoPlan,videoPlanHash,type VideoPlan } from '../core/linkedin-video-plan.ts';
export const VIDEO_DRAFT_COLLECTION='video_draft_previews',VIDEO_DRAFT_TTL_INDEX='video_draft_expiry_v1',VIDEO_DRAFT_TTL_MS=900000;
const workspace='smm-owner-workspace';
const id=(s:string)=>/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(s);
export type VideoDraftRecord={_id:string;workspaceId:string;plan:VideoPlan;hash:string;createdAt:number;purgeAt:Date;schema:'video-draft-review-v1';executionEligible:false};
export interface VideoDraftPort{
  insertOne(record:VideoDraftRecord):Promise<void>;
  findOne(workspaceId:string,draftId:string,now:number):Promise<VideoDraftRecord|null>;
}
function clock(n:number){if(!Number.isSafeInteger(n)||n<=0||n>8640000000000000)throw Error('invalid clock');return n;}
export async function connectVideoDraftPort(c:Collection<VideoDraftRecord>):Promise<VideoDraftPort>{
  if(c.collectionName!==VIDEO_DRAFT_COLLECTION)throw Error('dedicated video draft collection required');
  const indexes=await c.listIndexes().toArray();
  const i=indexes.find(x=>x.name===VIDEO_DRAFT_TTL_INDEX);
  if(!i||Object.keys(i.key).length!==1||i.key.purgeAt!==1||i.expireAfterSeconds!==0||i.partialFilterExpression||i.sparse)throw Error('required video draft TTL missing or invalid');
  if(indexes.some(x=>x.name!==VIDEO_DRAFT_TTL_INDEX&&x.expireAfterSeconds!==undefined))throw Error('unexpected additional video draft TTL');
  return {
    async insertOne(record){
      const r=await c.insertOne(record,{writeConcern:{w:'majority',j:true}});
      if(!r.acknowledged)throw Error('unacknowledged video draft');
    },
    findOne:(workspaceId,draftId,now)=>c.findOne({_id:draftId,workspaceId,purgeAt:{$gt:new Date(clock(now))}},
      {readPreference:'primary',readConcern:{level:'majority'}})
  };
}
export class VideoDraftStore{
  #port:VideoDraftPort;
  #now:()=>number;
  constructor(port:VideoDraftPort,now=Date.now){this.#port=port;this.#now=now;}
  async create(raw:unknown){
    const p=parseVideoPlan(raw),createdAt=clock(this.#now());
    if(p.expiresAt<=createdAt||p.expiresAt-createdAt>VIDEO_DRAFT_TTL_MS||p.expiresAt>8640000000000000)throw Error('invalid draft expiry');
    const record:VideoDraftRecord={_id:p.draftId,workspaceId:workspace,plan:p,hash:videoPlanHash(p),createdAt,
      purgeAt:new Date(p.expiresAt),schema:'video-draft-review-v1',executionEligible:false};
    await this.#port.insertOne(record);
    if(p.expiresAt<=clock(this.#now()))throw Error('expired draft');
    return p;
  }
  async read(workspaceId:string,draftId:string,planId:string):Promise<VideoPlan|null>{
    if(workspaceId!==workspace||!id(draftId)||!id(planId))return null;
    const r=await this.#port.findOne(workspace,draftId,clock(this.#now()));
    if(!r||r._id!==draftId||r.workspaceId!==workspace||r.schema!=='video-draft-review-v1'||r.executionEligible!==false)return null;
    const p=parseVideoPlan(r.plan);
    if(p.draftId!==draftId||p.planId!==planId||p.workspaceId!==workspace||r.hash!==videoPlanHash(p)||
      !(r.purgeAt instanceof Date)||r.purgeAt.getTime()!==p.expiresAt||p.expiresAt<=clock(this.#now())||
      !Number.isSafeInteger(r.createdAt)||r.createdAt<=0||r.createdAt>=p.expiresAt||p.expiresAt-r.createdAt>VIDEO_DRAFT_TTL_MS)return null;
    return p;
  }
}
