// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Simulation-only durable claims. Separate from real text claims and image review evidence.
import type { Collection,Filter } from 'mongodb';
import { randomUUID } from 'node:crypto';
import { parseImagePlan,imagePlanHash,type ImagePlan } from '../core/linkedin-image-plan.ts';

export const IMAGE_SIMULATION_COLLECTION='image_simulation_claims';
export type Stage='claimed'|'registering'|'uploading'|'uploaded'|'submitting'|'simulated'|'failed'|'unknown';
export type SimulationRecord={
  _id:string;draftId:string;workspaceId:string;accountId:string;hash:string;imageSha256:string;
  expiresAt:number;claimId:string;startedAt:number;updatedAt:number;stage:Stage;
  schema:'image-publication-simulation-v1';publicationEnabled:false;
};
export interface SimulationPort{
  insertOne(record:SimulationRecord):Promise<void>;
  advance(binding:SimulationRecord,next:Stage,now:number):Promise<boolean>;
}
const terminal=new Set<Stage>(['simulated','failed','unknown']);
const forward:Partial<Record<Stage,Stage>>={
  claimed:'registering',registering:'uploading',uploading:'uploaded',uploaded:'submitting',submitting:'simulated'
};
function clock(n:number){if(!Number.isSafeInteger(n)||n<=0)throw Error('invalid clock');return n;}

export class ImageSimulationLedger{
  #port:SimulationPort;
  constructor(port:SimulationPort){this.#port=port;}
  async claim(raw:ImagePlan,now:number):Promise<SimulationRecord>{
    const p=parseImagePlan(raw);clock(now);
    if(p.expiresAt<=now)throw Error('expired simulation plan');
    const r:SimulationRecord={_id:p.planId,draftId:p.draftId,workspaceId:p.workspaceId,accountId:p.accountId,
      hash:imagePlanHash(p),imageSha256:p.image.sha256,expiresAt:p.expiresAt,claimId:randomUUID(),
      startedAt:now,updatedAt:now,stage:'claimed',schema:'image-publication-simulation-v1',publicationEnabled:false};
    await this.#port.insertOne(r);
    return Object.freeze({...r});
  }
  async advance(r:SimulationRecord,next:Stage,now:number):Promise<SimulationRecord>{
    clock(now);
    if(r.schema!=='image-publication-simulation-v1'||r.publicationEnabled!==false||
      terminal.has(r.stage)||now<r.updatedAt||
      (next!=='failed'&&next!=='unknown'&&(forward[r.stage]!==next||now>=r.expiresAt)))
      throw Error('invalid simulation transition');
    if(!await this.#port.advance(r,next,now))throw Error('simulation claim unavailable');
    return Object.freeze({...r,stage:next,updatedAt:now});
  }
}
export async function connectImageSimulationPort(c:Collection<SimulationRecord>):Promise<SimulationPort>{
  if(c.collectionName!==IMAGE_SIMULATION_COLLECTION)throw Error('dedicated simulation collection required');
  const indexes=await c.listIndexes().toArray();
  if(!indexes.some(i=>i.name==='_id_'&&Object.keys(i.key).length===1&&i.key._id===1)||
    indexes.some(i=>i.expireAfterSeconds!==undefined))throw Error('simulation claim retention policy invalid');
  return {
    async insertOne(record){
      const r=await c.insertOne(record,{writeConcern:{w:'majority',j:true}});
      if(!r.acknowledged)throw Error('unacknowledged simulation claim');
    },
    async advance(binding,next,now){
      const r=await c.updateOne({...binding} as Filter<SimulationRecord>,
        {$set:{stage:next,updatedAt:now}},{writeConcern:{w:'majority',j:true}});
      if(!r.acknowledged)throw Error('unacknowledged simulation transition');
      return r.modifiedCount===1;
    }
  };
}
