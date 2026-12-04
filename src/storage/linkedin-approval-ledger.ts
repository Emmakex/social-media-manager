// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Durable metadata only. Never put this collection under the ephemeral draft TTL index.
import { randomUUID } from 'node:crypto';
import type { Collection, Filter, UpdateFilter } from 'mongodb';
import type { Outcome } from '../service/publication-service.ts';
export type ApprovalRecord={
  _id:string;draftId:string;workspaceId:string;accountId:string;hash:string;expiresAt:number;
  approvedBy:string;approvedAt:number;executionEpoch?:string;state:'approved'|'submitting'|'accepted'|'failed'|'unknown';
  claimId?:string;submittedAt?:number;completedAt?:number;providerId?:string;
};
type Query=Record<string,unknown>;
export interface ApprovalPort{
  insertOne(doc:ApprovalRecord):Promise<unknown>;
  findOne(filter:Query):Promise<ApprovalRecord|null>;
  updateOne(filter:Query,update:Query):Promise<{modifiedCount:number}>;
}
export type ApprovalBinding=Pick<ApprovalRecord,'_id'|'draftId'|'workspaceId'|'accountId'|'hash'|'expiresAt'|'approvedBy'|'executionEpoch'>;
export class ApprovalLedger{
  #port:ApprovalPort;
  constructor(port:ApprovalPort){this.#port=port;}
  async approve(b:ApprovalBinding,now:number){
    if(b.expiresAt<=now)throw Error('expired approval');
    // Unique plan ID: reapproval cannot recreate or overwrite a claim.
    await this.#port.insertOne({...b,approvedAt:now,state:'approved'});
  }
  async read(workspaceId:string,draftId:string,planId:string){
    return this.#port.findOne({_id:planId,workspaceId,draftId});
  }
  async claim(b:ApprovalBinding,now:number){
    if(b.expiresAt<=now)throw Error('expired approval');
    const claimId=randomUUID();
    const {expiresAt,...identity}=b;
    const r=await this.#port.updateOne({...identity,expiresAt:{$eq:expiresAt,$gt:now},state:'approved'},
      {$set:{state:'submitting',claimId,submittedAt:now}});
    if(r.modifiedCount!==1)throw Error('approval unavailable');
    return claimId;
  }
  async finish(b:ApprovalBinding,claimId:string,outcome:Outcome,now:number){
    if(!['accepted','failed','unknown'].includes(outcome.state))throw Error('invalid outcome');
    if(outcome.state==='accepted'&&!/^urn:li:(?:share|ugcPost):[0-9]{1,30}$/.test(outcome.providerId))throw Error('invalid receipt');
    const result=outcome.state==='accepted'?{state:outcome.state,providerId:outcome.providerId}:{state:outcome.state};
    const r=await this.#port.updateOne({...b,claimId,state:'submitting'},{$set:{...result,completedAt:now}});
    if(r.modifiedCount!==1)throw Error('claim unavailable');
  }
}
export function mongoApprovalPort(c:Collection<ApprovalRecord>):ApprovalPort{
  return {
    async insertOne(doc){const r=await c.insertOne(doc,{writeConcern:{w:'majority',j:true}});if(!r.acknowledged)throw Error('unacknowledged approval');return r;},
    findOne:f=>c.findOne(f as Filter<ApprovalRecord>,{readPreference:'primary',readConcern:{level:'majority'}}),
    async updateOne(f,u){const r=await c.updateOne(f as Filter<ApprovalRecord>,u as UpdateFilter<ApprovalRecord>,{writeConcern:{w:'majority',j:true}});if(!r.acknowledged)throw Error('unacknowledged claim');return {modifiedCount:r.modifiedCount};}
  };
}
