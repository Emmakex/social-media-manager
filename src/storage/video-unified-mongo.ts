// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Dedicated database runtime. No schema creation, role creation or destructive DDL.
import { MongoClient } from 'mongodb';
import { connectVideoDraftPort,VIDEO_DRAFT_COLLECTION,type VideoDraftRecord } from './video-draft-storage.ts';
import { connectVideoReviewPort,VIDEO_REVIEW_COLLECTION,type VideoReviewRecord } from './video-review-ledger.ts';
export const VIDEO_UNIFIED_DB='smm_video_review';
export const VIDEO_UNIFIED_MONGO='mongodb://127.0.0.1:27018';
export const VIDEO_DB_ROLES=Object.freeze({
  drafts:Object.freeze({user:'smm_video_drafts',role:'video_drafts_runtime',collection:VIDEO_DRAFT_COLLECTION,actions:Object.freeze(['find','insert','listIndexes'])}),
  reviews:Object.freeze({user:'smm_video_reviews',role:'video_reviews_runtime',collection:VIDEO_REVIEW_COLLECTION,actions:Object.freeze(['find','insert','listIndexes'])})
});
export type VideoDbKey=keyof typeof VIDEO_DB_ROLES;
export type VideoDbSecrets=Readonly<Record<VideoDbKey,string>>;
export function parseVideoDbSecrets(raw:unknown):VideoDbSecrets{
  if(!raw||typeof raw!=='object'||Array.isArray(raw))throw Error('invalid video database secrets');
  const o=raw as Record<string,unknown>,keys=Object.keys(VIDEO_DB_ROLES) as VideoDbKey[];
  if(Object.keys(o).length!==keys.length||keys.some(k=>typeof o[k]!=='string'||!/^[a-f0-9]{64}$/.test(o[k] as string))||
    new Set(keys.map(k=>o[k])).size!==keys.length)throw Error('independent database secrets required');
  return Object.freeze(Object.fromEntries(keys.map(k=>[k,o[k]])) as Record<VideoDbKey,string>);
}
export function assertVideoDbAuthority(raw:unknown,key:VideoDbKey){
  const r=VIDEO_DB_ROLES[key],s=(raw as {authInfo?:unknown}|null)?.authInfo;
  if(!s||typeof s!=='object')throw Error('database authority unavailable');
  const o=s as Record<string,unknown>;
  const exact=(value:unknown,expected:Record<string,string>)=>!!value&&typeof value==='object'&&Object.keys(value).length===Object.keys(expected).length&&Object.entries(expected).every(([k,v])=>(value as Record<string,unknown>)[k]===v);
  if(!Array.isArray(o.authenticatedUsers)||o.authenticatedUsers.length!==1||!exact(o.authenticatedUsers[0],{user:r.user,db:VIDEO_UNIFIED_DB})||
    !Array.isArray(o.authenticatedUserRoles)||o.authenticatedUserRoles.length!==1||!exact(o.authenticatedUserRoles[0],{role:r.role,db:VIDEO_UNIFIED_DB})||
    !Array.isArray(o.authenticatedUserPrivileges)||o.authenticatedUserPrivileges.length!==1)throw Error('unexpected database authority');
  const p=o.authenticatedUserPrivileges[0];
  if(!p||!exact(p.resource,{db:VIDEO_UNIFIED_DB,collection:r.collection})||!Array.isArray(p.actions)||
    JSON.stringify([...p.actions].sort())!==JSON.stringify([...r.actions].sort()))throw Error('unexpected database privileges');
}
export async function connectUnifiedVideoMongo(raw:unknown){
  const secrets=parseVideoDbSecrets(raw),keys=Object.keys(VIDEO_DB_ROLES) as VideoDbKey[];
  const clients=Object.fromEntries(keys.map(k=>[k,new MongoClient(VIDEO_UNIFIED_MONGO,{
    auth:{username:VIDEO_DB_ROLES[k].user,password:secrets[k]},authSource:VIDEO_UNIFIED_DB,authMechanism:'SCRAM-SHA-256',
    directConnection:true,retryWrites:false,serverSelectionTimeoutMS:5000,connectTimeoutMS:5000,maxPoolSize:2})])) as Record<VideoDbKey,MongoClient>;
  const close=async()=>{await Promise.allSettled(keys.map(k=>clients[k].close()));};
  try{
    for(const k of keys){await clients[k].connect();assertVideoDbAuthority(await clients[k].db(VIDEO_UNIFIED_DB).command({connectionStatus:1,showPrivileges:true}),k);}
    const draftPort=await connectVideoDraftPort(clients.drafts.db(VIDEO_UNIFIED_DB).collection<VideoDraftRecord>(VIDEO_DRAFT_COLLECTION));
    const reviewPort=await connectVideoReviewPort(clients.reviews.db(VIDEO_UNIFIED_DB).collection<VideoReviewRecord>(VIDEO_REVIEW_COLLECTION));
    return Object.freeze({draftPort,reviewPort,close});
  }catch{await close();throw Error('video review database configuration or authority unavailable');}
}
