// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Dedicated ephemeral draft storage; not the durable publication/claim ledger.
import { MongoClient,type Collection } from 'mongodb';
import { MongoPublicationStore,type Aggregate,type CollectionPort } from './mongo-publication.ts';
export const draftDatabase='smm_owner_drafts',draftCollection='draft_previews',draftIndex='draft_expiry_v1';
export type ExpiringDraft=Aggregate & {purgeAt:Date};
export function parseDraftDatabaseUri(uri:unknown){
  if(typeof uri!=='string'||!/^mongodb:\/\/smm_draft_writer:[a-f0-9]{64}@127\.0\.0\.1:27018\/smm_owner_drafts$/.test(uri))throw Error('dedicated draft database required');
  return uri;
}
export async function assertDraftExpiry(collection:Collection<ExpiringDraft>){
  const indexes=await collection.listIndexes().toArray();
  const i=indexes.find(x=>x.name===draftIndex);
  if(!i||Object.keys(i.key).length!==1||i.key.purgeAt!==1||i.expireAfterSeconds!==0||i.partialFilterExpression||i.sparse)throw Error('required draft TTL index missing or invalid');
}
export function expiringDraftStore(collection:Collection<ExpiringDraft>,now=Date.now){
  const port:CollectionPort={
    async insertOne(d){
      const p=d.plans[0];
      if(d.workspaceId!=='smm-owner-workspace'||d.revision!==1||d.plans.length!==1||!p||p.state!=='planned'||p.revision!==1||
        !Number.isSafeInteger(p.expiresAt)||p.expiresAt<=now()||p.expiresAt>now()+900000)throw Error('invalid ephemeral draft');
      const result=await collection.insertOne({...d,purgeAt:new Date(p.expiresAt)},{writeConcern:{w:'majority',j:true}});
      if(!result.acknowledged)throw Error('unacknowledged draft');
      return result;
    },
    async findOne(f){
      if(f.workspaceId!=='smm-owner-workspace'||typeof f._id!=='string')return null;
      const d=await collection.findOne({_id:f._id,workspaceId:f.workspaceId,purgeAt:{$gt:new Date(now())}},{readPreference:'primary',readConcern:{level:'majority'}});
      if(!d)return null;
      const {purgeAt,...a}=d;
      if(!(purgeAt instanceof Date)||a.plans.length!==1||a.plans[0]?.expiresAt!==purgeAt.getTime()||purgeAt.getTime()<=now())return null;
      return a;
    },
    async updateOne(){throw Error('ephemeral drafts cannot be modified or submitted');}
  };
  const store=new MongoPublicationStore(port);
  return Object.freeze({createPlanned:store.createPlanned.bind(store),read:store.read.bind(store)});
}
export async function connectDraftStorage(uri:unknown){
  const client=new MongoClient(parseDraftDatabaseUri(uri),{directConnection:true,retryWrites:false,serverSelectionTimeoutMS:5000,connectTimeoutMS:5000,maxPoolSize:4});
  try{
    await client.connect();
    const collection=client.db(draftDatabase).collection<ExpiringDraft>(draftCollection);
    await assertDraftExpiry(collection);
    return {store:expiringDraftStore(collection),close:()=>client.close()};
  }catch(e){await client.close();throw e;}
}
