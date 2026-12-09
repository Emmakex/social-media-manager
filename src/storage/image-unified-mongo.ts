// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Dedicated database runtime. No schema creation, role creation or destructive DDL.
import { MongoClient } from 'mongodb';
import { connectImageDraftPort,IMAGE_DRAFT_COLLECTION,type ImageDraftRecord } from './image-draft-storage.ts';
import { connectImageReviewPort,IMAGE_REVIEW_COLLECTION,type ImageReviewRecord } from './image-review-ledger.ts';
import { connectImageGrantPort,IMAGE_GRANT_COLLECTION,type GrantRecord } from './image-execution-grants.ts';
import { connectImageExecutionPort,IMAGE_EXECUTION_COLLECTION,ImageExecutionLedger,type ImageExecutionRecord } from './image-execution-ledger.ts';
export const IMAGE_UNIFIED_DB='smm_multimedia';
export const IMAGE_UNIFIED_MONGO='mongodb://127.0.0.1:27018';
export const IMAGE_DB_ROLES=Object.freeze({
  drafts:Object.freeze({user:'smm_media_drafts',role:'media_drafts_runtime',collection:IMAGE_DRAFT_COLLECTION,actions:Object.freeze(['find','insert','listIndexes'])}),
  reviews:Object.freeze({user:'smm_media_reviews',role:'media_reviews_runtime',collection:IMAGE_REVIEW_COLLECTION,actions:Object.freeze(['find','insert','listIndexes'])}),
  grants:Object.freeze({user:'smm_media_grants',role:'media_grants_runtime',collection:IMAGE_GRANT_COLLECTION,actions:Object.freeze(['find','insert','listIndexes'])}),
  execution:Object.freeze({user:'smm_media_execution',role:'media_execution_runtime',collection:IMAGE_EXECUTION_COLLECTION,actions:Object.freeze(['find','insert','listIndexes','update'])})
});
export type ImageDbKey=keyof typeof IMAGE_DB_ROLES;
export type ImageDbSecrets=Readonly<Record<ImageDbKey,string>>;
export function parseImageDbSecrets(raw:unknown):ImageDbSecrets{
  if(!raw||typeof raw!=='object'||Array.isArray(raw))throw Error('invalid image database secrets');
  const o=raw as Record<string,unknown>,keys=Object.keys(IMAGE_DB_ROLES) as ImageDbKey[];
  if(Object.keys(o).length!==keys.length||keys.some(k=>typeof o[k]!=='string'||!/^[a-f0-9]{64}$/.test(o[k] as string))||
    new Set(keys.map(k=>o[k])).size!==keys.length)throw Error('independent database secrets required');
  return Object.freeze(Object.fromEntries(keys.map(k=>[k,o[k]])) as Record<ImageDbKey,string>);
}
export function assertImageDbAuthority(raw:unknown,key:ImageDbKey){
  const r=IMAGE_DB_ROLES[key],s=(raw as {authInfo?:unknown}|null)?.authInfo;
  if(!s||typeof s!=='object')throw Error('database authority unavailable');
  const o=s as Record<string,unknown>;
  const exact=(value:unknown,expected:Record<string,string>)=>!!value&&typeof value==='object'&&Object.keys(value).length===Object.keys(expected).length&&Object.entries(expected).every(([k,v])=>(value as Record<string,unknown>)[k]===v);
  if(!Array.isArray(o.authenticatedUsers)||o.authenticatedUsers.length!==1||!exact(o.authenticatedUsers[0],{user:r.user,db:IMAGE_UNIFIED_DB})||
    !Array.isArray(o.authenticatedUserRoles)||o.authenticatedUserRoles.length!==1||!exact(o.authenticatedUserRoles[0],{role:r.role,db:IMAGE_UNIFIED_DB})||
    !Array.isArray(o.authenticatedUserPrivileges)||o.authenticatedUserPrivileges.length!==1)throw Error('unexpected database authority');
  const p=o.authenticatedUserPrivileges[0];
  if(!p||!exact(p.resource,{db:IMAGE_UNIFIED_DB,collection:r.collection})||!Array.isArray(p.actions)||
    JSON.stringify([...p.actions].sort())!==JSON.stringify([...r.actions].sort()))throw Error('unexpected database privileges');
}
export async function connectUnifiedImageMongo(raw:unknown){
  const secrets=parseImageDbSecrets(raw),keys=Object.keys(IMAGE_DB_ROLES) as ImageDbKey[];
  const clients=Object.fromEntries(keys.map(k=>[k,new MongoClient(IMAGE_UNIFIED_MONGO,{
    auth:{username:IMAGE_DB_ROLES[k].user,password:secrets[k]},authSource:IMAGE_UNIFIED_DB,authMechanism:'SCRAM-SHA-256',
    directConnection:true,retryWrites:false,serverSelectionTimeoutMS:5000,connectTimeoutMS:5000,maxPoolSize:2})])) as Record<ImageDbKey,MongoClient>;
  const close=async()=>{await Promise.allSettled(keys.map(k=>clients[k].close()));};
  try{
    for(const k of keys){await clients[k].connect();assertImageDbAuthority(await clients[k].db(IMAGE_UNIFIED_DB).command({connectionStatus:1,showPrivileges:true}),k);}
    const draftPort=await connectImageDraftPort(clients.drafts.db(IMAGE_UNIFIED_DB).collection<ImageDraftRecord>(IMAGE_DRAFT_COLLECTION));
    const reviewPort=await connectImageReviewPort(clients.reviews.db(IMAGE_UNIFIED_DB).collection<ImageReviewRecord>(IMAGE_REVIEW_COLLECTION));
    const grants=await connectImageGrantPort(clients.grants.db(IMAGE_UNIFIED_DB).collection<GrantRecord>(IMAGE_GRANT_COLLECTION));
    const ledger=new ImageExecutionLedger(await connectImageExecutionPort(clients.execution.db(IMAGE_UNIFIED_DB).collection<ImageExecutionRecord>(IMAGE_EXECUTION_COLLECTION)));
    return Object.freeze({draftPort,reviewPort,grants,ledger,close});
  }catch{await close();throw Error('multimedia database configuration or authority unavailable');}
}
