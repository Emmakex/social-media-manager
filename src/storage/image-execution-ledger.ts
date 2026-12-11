// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Unmounted persistence candidate. A ledger is not an execution authority.
// Trusted owner grant resolution, OAuth, identity and transport belong to a
// separate reviewed runtime. Never deserialize a grant from MCP arguments.
import type { Collection,Filter } from 'mongodb';
import { randomUUID } from 'node:crypto';
import { MAX_IMAGE_READINESS_CHECKS,IMAGE_READINESS_INTERVAL_MS } from '../core/image-readiness-policy.ts';
import { parseImagePlan,imagePlanHash,type ImagePlan } from '../core/linkedin-image-plan.ts';
import type { ImageReviewRecord } from './image-review-ledger.ts';

export const IMAGE_EXECUTION_COLLECTION='image_execution_claims';
export const IMAGE_EXECUTION_VERSION='202610';
const workspace='smm-owner-workspace',actor='smm-owner';
const uuid=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(v);
const hex=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const imageUrn=(v:unknown):v is string=>typeof v==='string'&&/^urn:li:image:[A-Za-z0-9_-]{1,128}$/.test(v);
const postUrn=(v:unknown):v is string=>typeof v==='string'&&/^urn:li:(?:share|ugcPost):[0-9]{1,30}$/.test(v);
function clock(v:number){if(!Number.isSafeInteger(v)||v<=0)throw Error('invalid clock');return v;}
// Separate trusted owner authorization. Review-only receipts never grant this.
// This increment provides no grant issuance, endpoint or production wiring.
export type ImageExecutionGrant=Readonly<{
  schema:'image-execution-grant-v1';grantId:string;epoch:string;approvedBy:'smm-owner';
  workspaceId:string;draftId:string;planId:string;accountId:string;hash:string;imageSha256:string;
  version:'202610';issuedAt:number;expiresAt:number;
}>;
export type ImageExecutionStage='claimed'|'registering'|'registered'|'uploading'|'uploaded'|'checking'|'available'|'submitting'|'accepted'|'failed'|'unknown';
export type ImageExecutionRecord=Readonly<{
  _id:string;draftId:string;workspaceId:string;accountId:string;hash:string;imageSha256:string;
  schema:'image-execution-claim-v1';version:'202610';grantId:string;epoch:string;claimId:string;
  expiresAt:number;startedAt:number;updatedAt:number;stage:ImageExecutionStage;
  imageUrn:string|null;providerId:string|null;availableAt:number|null;readinessChecks:number;
}>;
export interface ImageExecutionPort{
  insertOne(record:ImageExecutionRecord):Promise<void>;
  compareAndAdvance(previous:ImageExecutionRecord,next:ImageExecutionRecord):Promise<boolean>;
  findOne(workspaceId:string,draftId:string,planId:string):Promise<ImageExecutionRecord|null>;
}
type Advance=Readonly<{stage:ImageExecutionStage;imageUrn?:string;providerId?:string}>;
const terminal=new Set<ImageExecutionStage>(['accepted','failed','unknown']);
const forward:Partial<Record<ImageExecutionStage,ImageExecutionStage>>={
  claimed:'registering',registering:'registered',registered:'uploading',uploading:'uploaded',uploaded:'checking',checking:'available',available:'submitting',submitting:'accepted'
};
const knownStages=new Set<ImageExecutionStage>([...Object.keys(forward) as ImageExecutionStage[],...terminal]);
const imageStages=new Set<ImageExecutionStage>(['registered','uploading','uploaded','checking','available','submitting','accepted']);
const availableStages=new Set<ImageExecutionStage>(['available','submitting','accepted']);
function checkRecord(r:ImageExecutionRecord){
  if(!r||r.schema!=='image-execution-claim-v1'||r.version!==IMAGE_EXECUTION_VERSION||r.workspaceId!==workspace||
    !uuid(r._id)||!uuid(r.draftId)||!uuid(r.grantId)||!uuid(r.claimId)||!hex(r.epoch)||!hex(r.hash)||!hex(r.imageSha256)||
    !/^linkedin-personal:[a-f0-9]{64}$/.test(r.accountId)||!knownStages.has(r.stage)||
    clock(r.startedAt)>=clock(r.expiresAt)||clock(r.updatedAt)<r.startedAt||
    (r.imageUrn!==null&&!imageUrn(r.imageUrn))||(imageStages.has(r.stage)&&r.imageUrn===null)||
    (r.providerId!==null&&!postUrn(r.providerId))||(r.stage==='accepted')!==(r.providerId!==null)||
    (r.availableAt!==null&&(clock(r.availableAt)<r.startedAt||r.availableAt>r.updatedAt||r.imageUrn===null))||
    (availableStages.has(r.stage)&&r.availableAt===null)||!Number.isSafeInteger(r.readinessChecks)||r.readinessChecks<0||
    r.readinessChecks>MAX_IMAGE_READINESS_CHECKS||((r.stage==='checking'||availableStages.has(r.stage))&&r.readinessChecks<1))throw Error('invalid execution record');
  return r;
}
export class ImageExecutionLedger{
  #port:ImageExecutionPort;
  constructor(port:ImageExecutionPort){this.#port=port;}
  async claim(raw:ImagePlan,review:ImageReviewRecord,grant:ImageExecutionGrant,activeEpoch:string,now:number){
    const p=parseImagePlan(raw);clock(now);const hash=imagePlanHash(p);
    if(p.expiresAt<=now||!review||review.schema!=='linkedin-image-review-v1'||review.state!=='reviewed'||
      review.executionEligible!==false||review.approvedBy!==actor||review._id!==p.planId||review.draftId!==p.draftId||
      review.workspaceId!==workspace||review.accountId!==p.accountId||review.hash!==hash||
      review.imageSha256!==p.image.sha256||review.expiresAt!==p.expiresAt||clock(review.approvedAt)>now||
      review.approvedAt>=review.expiresAt)throw Error('review evidence denied');
    if(!grant||grant.schema!=='image-execution-grant-v1'||grant.version!==IMAGE_EXECUTION_VERSION||
      !uuid(grant.grantId)||!hex(activeEpoch)||grant.epoch!==activeEpoch||grant.approvedBy!==actor||
      grant.workspaceId!==workspace||grant.planId!==p.planId||grant.draftId!==p.draftId||grant.accountId!==p.accountId||
      grant.hash!==hash||grant.imageSha256!==p.image.sha256||clock(grant.issuedAt)<review.approvedAt||grant.issuedAt>now||
      clock(grant.expiresAt)<=now||grant.expiresAt>p.expiresAt||grant.expiresAt-grant.issuedAt>600000)throw Error('separate execution grant denied');
    const record:ImageExecutionRecord=Object.freeze({_id:p.planId,draftId:p.draftId,workspaceId:workspace,accountId:p.accountId,
      hash,imageSha256:p.image.sha256,schema:'image-execution-claim-v1',version:IMAGE_EXECUTION_VERSION,
      grantId:grant.grantId,epoch:activeEpoch,claimId:randomUUID(),expiresAt:grant.expiresAt,startedAt:now,updatedAt:now,
      stage:'claimed',imageUrn:null,providerId:null,availableAt:null,readinessChecks:0});
    checkRecord(record);
    // Unique per-plan _id; no upsert, lease takeover, release or replay.
    // Unknown insert result is NOT permission to proceed.
    await this.#port.insertOne(record);
    return record;
  }
  async advance(previous:ImageExecutionRecord,change:Advance,now:number){
    const r=Object.freeze({...checkRecord(previous)}),q=Object.freeze({...change});clock(now);
    if(terminal.has(r.stage)||now<r.updatedAt||!knownStages.has(q.stage)||
      (q.stage!=='failed'&&q.stage!=='unknown'&&forward[r.stage]!==q.stage&&!(r.stage==='checking'&&q.stage==='checking')))throw Error('execution transition denied');
    // Known response evidence can be recorded after expiry. No fresh
    // external operation may be started after grant expiry.
    const starting=['registering','uploading','checking','submitting'].includes(q.stage);
    if(starting&&now>=r.expiresAt)throw Error('execution expired');
    if(q.stage==='checking'&&(r.readinessChecks>=MAX_IMAGE_READINESS_CHECKS||
      (r.stage==='checking'&&now-r.updatedAt<IMAGE_READINESS_INTERVAL_MS)))throw Error('readiness read limit');
    if(q.stage==='registered'?!imageUrn(q.imageUrn):q.imageUrn!==undefined)throw Error('image binding denied');
    if(q.stage==='accepted'?!postUrn(q.providerId):q.providerId!==undefined)throw Error('post receipt denied');
    if(q.stage==='submitting'&&(r.availableAt===null||now-r.availableAt>30000))throw Error('fresh readiness required');
    // A definitive failure after submission needs actual provider evidence in
    // the future controller. Never infer it from a timeout or crash.
    const next:ImageExecutionRecord=Object.freeze({...r,stage:q.stage,updatedAt:now,
      imageUrn:q.stage==='registered'?q.imageUrn!:r.imageUrn,providerId:q.stage==='accepted'?q.providerId!:null,
      availableAt:q.stage==='available'?now:r.availableAt,readinessChecks:r.readinessChecks+(q.stage==='checking'?1:0)});
    checkRecord(next);
    if(!await this.#port.compareAndAdvance(r,next))throw Error('execution claim unavailable');
    return next;
  }
  async receipt(workspaceId:string,draftId:string,planId:string){
    if(workspaceId!==workspace||!uuid(draftId)||!uuid(planId))throw Error('receipt denied');
    const r=await this.#port.findOne(workspaceId,draftId,planId);
    if(!r||r._id!==planId||r.draftId!==draftId||r.workspaceId!==workspaceId)throw Error('receipt unavailable');
    checkRecord(r);
    return Object.freeze({draftId,planId,state:r.stage,imageIdKnown:r.imageUrn!==null,providerIdKnown:r.providerId!==null,
      verified:false as const,reconciliationRequired:r.stage==='accepted'||r.stage==='unknown'||!terminal.has(r.stage),
      retryAllowed:false as const,publicationEnabled:false as const});
  }
}
export async function connectImageExecutionPort(c:Collection<ImageExecutionRecord>):Promise<ImageExecutionPort>{
  if(c.collectionName!==IMAGE_EXECUTION_COLLECTION)throw Error('dedicated image execution collection required');
  const indexes=await c.listIndexes().toArray();
  if(!indexes.some(i=>i.name==='_id_'&&Object.keys(i.key).length===1&&i.key._id===1)||
    indexes.some(i=>i.expireAfterSeconds!==undefined))throw Error('execution evidence retention policy invalid');
  return {
    async insertOne(record){
      const r=await c.insertOne(record,{writeConcern:{w:'majority',j:true}});
      if(!r.acknowledged)throw Error('unacknowledged execution claim');
    },
    async compareAndAdvance(previous,next){
      // Exact record CAS. No upsert or reset; retain all immutable bindings.
      const r=await c.updateOne({...previous} as Filter<ImageExecutionRecord>,
        {$set:{stage:next.stage,updatedAt:next.updatedAt,imageUrn:next.imageUrn,providerId:next.providerId,availableAt:next.availableAt,readinessChecks:next.readinessChecks}},
        {writeConcern:{w:'majority',j:true}});
      if(!r.acknowledged)throw Error('unacknowledged execution transition');
      return r.modifiedCount===1;
    },
    findOne:(workspaceId,draftId,planId)=>c.findOne({_id:planId,workspaceId,draftId},{readPreference:'primary',readConcern:{level:'majority'}})
  };
}
