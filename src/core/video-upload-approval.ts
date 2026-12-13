// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Upload-only owner authorization. No text post, provider URN input or credentials.
import { createHash } from 'node:crypto';
import { VIDEO_VERSION } from '../providers/linkedin-rest-video-contract.ts';
import { videoUploadReviewHashCandidate } from '../providers/linkedin-video-upload-sequence.ts';
export const UPLOAD_APPROVAL_MS=900000;
const hex=/^[a-f0-9]{64}$/,uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const pos=(x:unknown):x is number=>typeof x==='number'&&Number.isSafeInteger(x)&&x>0;
function deny():never{throw Error('video upload authorization unavailable');}
function exact(v:unknown,keys:string[]){
  if(!v||typeof v!=='object'||Array.isArray(v)||Object.getPrototypeOf(v)!==Object.prototype)deny();
  const o=v as Record<string,unknown>;
  if(Reflect.ownKeys(o).length!==keys.length||keys.some(k=>!Object.hasOwn(o,k)||!('value' in Object.getOwnPropertyDescriptor(o,k)!)))deny();
  return o;
}
export function parseVideoUploadPlan(v:unknown){
  const o=exact(v,['schema','planId','accountId','owner','sha256','byteLength','createdAt','expiresAt','publicationEnabled']);
  if(o.schema!=='linkedin-video-upload-approval-v1'||typeof o.planId!=='string'||!uuid.test(o.planId)||
    typeof o.accountId!=='string'||!/^linkedin-personal:[a-f0-9]{64}$/.test(o.accountId)||
    typeof o.owner!=='string'||!/^urn:li:person:[A-Za-z0-9_-]{1,128}$/.test(o.owner)||
    typeof o.sha256!=='string'||!hex.test(o.sha256)||!pos(o.byteLength)||o.byteLength<16||o.byteLength>160*1024*1024||
    !pos(o.createdAt)||!pos(o.expiresAt)||o.expiresAt<=o.createdAt||o.expiresAt-o.createdAt>UPLOAD_APPROVAL_MS||o.publicationEnabled!==false)deny();
  return Object.freeze({schema:'linkedin-video-upload-approval-v1' as const,planId:o.planId,accountId:o.accountId,owner:o.owner,
    sha256:o.sha256,byteLength:o.byteLength,createdAt:o.createdAt,expiresAt:o.expiresAt,publicationEnabled:false as const});
}
export type VideoUploadPlan=ReturnType<typeof parseVideoUploadPlan>;
export function assertCurrentUploadPlan(v:unknown,now:number){
  const p=parseVideoUploadPlan(v);
  if(!pos(now)||p.createdAt>now||p.expiresAt<=now)deny();
  return p;
}
export function uploadApprovalHash(v:unknown){
  const p=parseVideoUploadPlan(v);
  return createHash('sha256').update(JSON.stringify(['owner-video-upload-grant-v1',p.planId,p.accountId,p.createdAt,
    videoUploadReviewHashCandidate(p),VIDEO_VERSION])).digest('hex');
}
export function parseVideoUploadGrant(v:unknown){
  const o=exact(v,['schema','plan','hash','approvedAt','approvedBy','publicationEnabled']);
  const p=parseVideoUploadPlan(o.plan);
  if(o.schema!=='linkedin-video-upload-grant-v1'||o.hash!==uploadApprovalHash(p)||!pos(o.approvedAt)||
    o.approvedAt<p.createdAt||o.approvedAt>=p.expiresAt||o.approvedBy!=='smm-owner'||o.publicationEnabled!==false)deny();
  return Object.freeze({schema:'linkedin-video-upload-grant-v1' as const,plan:p,hash:o.hash as string,approvedAt:o.approvedAt,
    approvedBy:'smm-owner' as const,publicationEnabled:false as const});
}
export type VideoUploadGrant=ReturnType<typeof parseVideoUploadGrant>;
