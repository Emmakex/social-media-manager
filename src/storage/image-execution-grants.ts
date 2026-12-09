// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Independent owner execution authority; no MCP write path, no grant renewal.
import type { Collection } from 'mongodb';
import type { ImageExecutionGrant } from './image-execution-ledger.ts';
export const IMAGE_GRANT_COLLECTION='image_execution_grants';
export type GrantRecord=ImageExecutionGrant & Readonly<{_id:string}>;
export interface ImageGrantPort{
  insertOne(record:GrantRecord):Promise<void>;
  findOne(workspaceId:string,draftId:string,planId:string):Promise<GrantRecord|null>;
}
export async function connectImageGrantPort(c:Collection<GrantRecord>):Promise<ImageGrantPort>{
  if(c.collectionName!==IMAGE_GRANT_COLLECTION)throw Error('dedicated grant collection required');
  const indexes=await c.listIndexes().toArray();
  if(!indexes.some(i=>i.name==='_id_'&&Object.keys(i.key).length===1&&i.key._id===1)||
    indexes.some(i=>i.expireAfterSeconds!==undefined))throw Error('grant retention policy invalid');
  return {
    async insertOne(record){
      if(record._id!==record.planId)throw Error('invalid grant key');
      const r=await c.insertOne(record,{writeConcern:{w:'majority',j:true}});
      if(!r.acknowledged)throw Error('unacknowledged execution grant');
    },
    findOne:(workspaceId,draftId,planId)=>c.findOne({_id:planId,workspaceId,draftId},{readPreference:'primary',readConcern:{level:'majority'}})
  };
}
