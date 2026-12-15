// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Pure offline contract candidate for versioned Images + Posts API.
// No fetch, credentials, execution permit, provider registration or runtime wiring.
import { createHash } from 'node:crypto';
import { encodeLinkedInCommentary } from './linkedin-little-text.ts';
import { assertApprovedImagePlan,type ImagePlan } from '../core/linkedin-image-plan.ts';

export const REST_IMAGE_CONTRACT_VERSION='202610';
export const REST_IMAGE_INITIALIZE_URL='https://api.linkedin.com/rest/images?action=initializeUpload';
export const REST_IMAGE_POST_URL='https://api.linkedin.com/rest/posts';
const imageId=/^urn:li:image:([A-Za-z0-9_-]{1,128})$/;
const subjectPattern=/^[A-Za-z0-9_-]{1,128}$/;
const hex=/^[a-f0-9]{64}$/;
const clock=(n:number)=>{if(!Number.isSafeInteger(n)||n<=0)throw Error('invalid clock');return n;};
function object(v:unknown){
  if(!v||typeof v!=='object'||Array.isArray(v)||Object.getPrototypeOf(v)!==Object.prototype)throw Error('invalid provider object');
  return v as Record<string,unknown>;
}
function imageUrn(v:unknown){
  if(typeof v!=='string'||!imageId.test(v))throw Error('invalid Images API URN');
  return v;
}
function person(subject:string){
  if(typeof subject!=='string'||!subjectPattern.test(subject))throw Error('invalid personal subject');
  return 'urn:li:person:'+subject;
}
const headers=Object.freeze({'content-type':'application/json','linkedin-version':REST_IMAGE_CONTRACT_VERSION,'x-restli-protocol-version':'2.0.0'});

type Identity=Readonly<{subject:string;clientId:string}>;
function checkedAuthor(plan:ImagePlan,identity:Identity){
  const author=person(identity.subject);
  if(typeof identity.clientId!=='string'||!identity.clientId||identity.clientId.length>256||/[\x00-\x20\x7f]/.test(identity.clientId))
    throw Error('invalid client binding');
  const account='linkedin-personal:'+createHash('sha256').update(JSON.stringify([identity.clientId,identity.subject])).digest('hex');
  if(plan.accountId!==account)throw Error('account mismatch');
  return author;
}
export function prepareRestImageInitializeCandidate(input:{plan:ImagePlan;approvedHash:string;bytes:Uint8Array;identity:Identity},now:number){
  const p=assertApprovedImagePlan(input.plan,input.approvedHash,input.bytes,clock(now));
  const owner=checkedAuthor(p,input.identity);
  return Object.freeze({url:REST_IMAGE_INITIALIZE_URL,method:'POST' as const,headers,
    body:JSON.stringify({initializeUploadRequest:{owner}}),
    contractOnly:true as const,publicationEnabled:false as const});
}
// Parse the documented asynchronous initializeUpload response. Restrict to the
// reviewed URL shape; never infer or convert an asset ID from the legacy API.
// A parsed destination is not permission to transmit any bytes.
export type ImageCapabilityDiagnostic='CAPABILITY_URL_INVALID'|'CAPABILITY_EXPIRY_INVALID'|
  'CAPABILITY_EXPIRED'|'CAPABILITY_ORIGIN_DENIED'|'CAPABILITY_URL_NONCANONICAL'|
  'CAPABILITY_PATH_DENIED'|'CAPABILITY_SYNC_DENIED';
export type PathShapeDiagnostic='PATH_PREFIX_DENIED'|'PATH_SEGMENT_COUNT_DENIED'|'PATH_ID_MISMATCH'|'PATH_ARTIFACT_DENIED'|'PATH_INDEX_DENIED';
export class ImageCapabilityError extends Error{
  readonly code:ImageCapabilityDiagnostic;
  readonly pathShape?:PathShapeDiagnostic;
  constructor(code:ImageCapabilityDiagnostic,pathShape?:PathShapeDiagnostic){super(code);this.code=code;this.pathShape=pathShape;}
}
export function parseRestImageInitialization(raw:unknown,now:number){
  clock(now);
  const v=object(object(raw).value);
  const image=imageUrn(v.image),id=imageId.exec(image)![1];
  if(typeof v.uploadUrl!=='string'||v.uploadUrl.length>4096||/[\x00-\x20\x7f\\#]/.test(v.uploadUrl))
    throw new ImageCapabilityError('CAPABILITY_URL_INVALID');
  if(typeof v.uploadUrlExpiresAt!=='number'||!Number.isSafeInteger(v.uploadUrlExpiresAt))
    throw new ImageCapabilityError('CAPABILITY_EXPIRY_INVALID');
  if(v.uploadUrlExpiresAt<=now)throw new ImageCapabilityError('CAPABILITY_EXPIRED');
  let url:URL;
  try{url=new URL(v.uploadUrl);}catch{throw new ImageCapabilityError('CAPABILITY_URL_INVALID');}
  if(url.origin!=='https://www.linkedin.com'||url.username||url.password)
    throw new ImageCapabilityError('CAPABILITY_ORIGIN_DENIED');
  if(url.href!==v.uploadUrl)throw new ImageCapabilityError('CAPABILITY_URL_NONCANONICAL');
  // Explicit compatibility candidate: both documented image artifact names.
  // Never rewrite the returned capability or permit arbitrary path segments.
  const allowedPaths=[
    '/dms-uploads/'+id+'/uploaded-image/0',
    '/dms-uploads/'+id+'/feedshare-uploadedImage/0'
  ];
  if(!allowedPaths.includes(url.pathname)){
    const parts=url.pathname.split('/');
    const shape:PathShapeDiagnostic=parts[1]!=='dms-uploads'?'PATH_PREFIX_DENIED':
      parts.length!==5?'PATH_SEGMENT_COUNT_DENIED':parts[2]!==id?'PATH_ID_MISMATCH':
      !['uploaded-image','feedshare-uploadedImage'].includes(parts[3])?'PATH_ARTIFACT_DENIED':'PATH_INDEX_DENIED';
    throw new ImageCapabilityError('CAPABILITY_PATH_DENIED',shape);
  }
  if(!url.search||url.searchParams.getAll('sync').length!==1||url.searchParams.get('sync')!=='0')
    throw new ImageCapabilityError('CAPABILITY_SYNC_DENIED');
  return Object.freeze({image,uploadUrl:v.uploadUrl,uploadUrlExpiresAt:v.uploadUrlExpiresAt});
}
// Lab-only alternative: the response's image URN and opaque URL form one
// capability, not a URL reconstructed from the URN. This pure parser does NOT
// establish provenance: only the closed authenticated initializer exchange can
// bind a capability for a later PUT. Existing owner CLI uses the strict parser.
export function parseProviderIssuedImageCapability(raw:unknown,now:number){
  clock(now);
  const v=object(object(raw).value);
  const image=imageUrn(v.image);
  if(typeof v.uploadUrl!=='string'||v.uploadUrl.length>4096||/[\x00-\x20\x7f\\#]/.test(v.uploadUrl))
    throw new ImageCapabilityError('CAPABILITY_URL_INVALID');
  if(typeof v.uploadUrlExpiresAt!=='number'||!Number.isSafeInteger(v.uploadUrlExpiresAt))
    throw new ImageCapabilityError('CAPABILITY_EXPIRY_INVALID');
  if(v.uploadUrlExpiresAt<=now)throw new ImageCapabilityError('CAPABILITY_EXPIRED');
  let url:URL;
  try{url=new URL(v.uploadUrl);}catch{throw new ImageCapabilityError('CAPABILITY_URL_INVALID');}
  if(url.origin!=='https://www.linkedin.com'||url.username||url.password)
    throw new ImageCapabilityError('CAPABILITY_ORIGIN_DENIED');
  if(url.href!==v.uploadUrl)throw new ImageCapabilityError('CAPABILITY_URL_NONCANONICAL');
  // Local security envelope, NOT a provider guarantee. No fixed segment count,
  // image-ID embedding, artifact name or index. Keep only the upload namespace
  // with unambiguous ASCII segments: no escapes, empty segments, dot traversal
  // or alternate delimiters. Never decode, normalize, or reconstruct the URL.
  if(!url.pathname.startsWith('/dms-uploads/'))throw new ImageCapabilityError('CAPABILITY_PATH_DENIED');
  const segments=url.pathname.slice('/dms-uploads/'.length).split('/');
  if(segments.some(part=>! /^[A-Za-z0-9._~-]+$/.test(part)||part==='.'||part==='..'))
    throw new ImageCapabilityError('CAPABILITY_PATH_DENIED');
  // Query stays opaque and byte-for-byte unchanged. No mandatory sync key;
  // explicitly synchronous/ambiguous requests remain denied. Require a query
  // for this conservative candidate, reject malformed escapes and controls.
  if(!url.search||/%(?![0-9a-f]{2})|%(?:0[0-9a-f]|1[0-9a-f]|7f)/i.test(url.search))
    throw new ImageCapabilityError('CAPABILITY_URL_INVALID');
  const sync=url.searchParams.getAll('sync');
  if(sync.length>1||(sync.length===1&&sync[0]!=='0'))
    throw new ImageCapabilityError('CAPABILITY_SYNC_DENIED');
  return Object.freeze({image,uploadUrl:v.uploadUrl,uploadUrlExpiresAt:v.uploadUrlExpiresAt});
}
// Pure request preparation for the documented image PUT. The initializer
// observation must come from the same plan's durable claim in a future runtime.
// No Authorization header or live transport is constructed here.
type ImageUploadPreparation={
  plan:ImagePlan;approvedHash:string;bytes:Uint8Array;identity:Identity;
  initialization:Readonly<{planId:string;hash:string;accountId:string;imageSha256:string;
    version:typeof REST_IMAGE_CONTRACT_VERSION;observedAt:number;body:unknown}>
};
function prepareImageUpload(input:ImageUploadPreparation,now:number,parseCapability:typeof parseRestImageInitialization){
  const bytes=Buffer.from(input.bytes);
  const p=assertApprovedImagePlan(input.plan,input.approvedHash,bytes,clock(now));
  checkedAuthor(p,input.identity);
  const i=input.initialization;
  if(!i||i.planId!==p.planId||i.hash!==input.approvedHash||i.accountId!==p.accountId||
    i.imageSha256!==p.image.sha256||i.version!==REST_IMAGE_CONTRACT_VERSION||
    !Number.isSafeInteger(i.observedAt)||i.observedAt<=0||i.observedAt>now)
    throw Error('initialization binding mismatch');
  const capability=parseCapability(i.body,now);
  return Object.freeze({url:capability.uploadUrl,method:'PUT' as const,
    headers:Object.freeze({'content-type':p.image.mime}),body:bytes,
    image:capability.image,uploadUrlExpiresAt:capability.uploadUrlExpiresAt,
    contractOnly:true as const,publicationEnabled:false as const});
}
export function prepareRestImageUploadCandidate(input:ImageUploadPreparation,now:number){
  return prepareImageUpload(input,now,parseRestImageInitialization);
}
// Pure lab preparation only; cannot authenticate the initializer observation.
export function prepareProviderIssuedImageUploadCandidate(input:ImageUploadPreparation,now:number){
  return prepareImageUpload(input,now,parseProviderIssuedImageCapability);
}
// A successful asynchronous byte upload does not prove availability.
// No retry, implicit fallback, post creation or readiness assertion.
export function classifyRestImageUploadObservation(status:number,redirected:boolean){
  const state=redirected===false&&status===201?'uploaded-unverified':
    redirected===false&&[400,401,403,404,413,415,422].includes(status)?'failed':'unknown';
  return Object.freeze({state,readinessVerified:false as const,publicationEnabled:false as const,
    reconciliationRequired:state==='unknown'});
}
type Availability='available'|'pending'|'failed'|'unknown';
export function classifyRestImageAvailability(input:{image:string;owner:string;status:number;redirected:boolean;body:unknown}):Availability{
  try{
    imageUrn(input.image);
    if(!/^urn:li:person:[A-Za-z0-9_-]{1,128}$/.test(input.owner)||input.redirected!==false||input.status!==200)return 'unknown';
    const v=object(input.body);
    if(v.id!==input.image||v.owner!==input.owner)return 'unknown';
    if(v.status==='AVAILABLE')return 'available';
    if(v.status==='PROCESSING'||v.status==='WAITING_UPLOAD')return 'pending';
    if(v.status==='PROCESSING_FAILED')return 'failed';
    return 'unknown';
  }catch{return 'unknown';}
}
// In a future runtime the binding MUST come from a trusted durable claim,
// and readiness from authenticated provider readback. The offline test supplies
// synthetic observations; this function does not authenticate their provenance.
type UploadBinding=Readonly<{
  schema:'rest-image-upload-contract-v1';version:typeof REST_IMAGE_CONTRACT_VERSION;
  planId:string;hash:string;imageSha256:string;accountId:string;image:string;uploadedAt:number;
}>;
type Readiness=Readonly<{status:number;redirected:boolean;body:unknown;observedAt:number}>;
export function prepareRestImagePostCandidate(input:{
  plan:ImagePlan;approvedHash:string;bytes:Uint8Array;identity:Identity;
  binding:UploadBinding;readiness:Readiness
},now:number){
  const p=assertApprovedImagePlan(input.plan,input.approvedHash,input.bytes,clock(now));
  const author=checkedAuthor(p,input.identity),b=input.binding,r=input.readiness;
  if(!b||b.schema!=='rest-image-upload-contract-v1'||b.version!==REST_IMAGE_CONTRACT_VERSION||
    b.planId!==p.planId||b.hash!==input.approvedHash||!hex.test(b.hash)||
    b.imageSha256!==p.image.sha256||b.accountId!==p.accountId||
    !Number.isSafeInteger(b.uploadedAt)||b.uploadedAt<=0||b.uploadedAt>now)
    throw Error('upload binding mismatch');
  const image=imageUrn(b.image);
  // Conservative candidate policy: require a fresh exact-image, exact-owner
  // availability observation after upload. No write-only success shortcut.
  if(!r||!Number.isSafeInteger(r.observedAt)||r.observedAt<b.uploadedAt||
    r.observedAt>now||now-r.observedAt>30000||
    classifyRestImageAvailability({image,owner:author,status:r.status,redirected:r.redirected,body:r.body})!=='available')
    throw Error('image availability not established');
  const payload={author,commentary:encodeLinkedInCommentary(p.text),visibility:'PUBLIC',
    distribution:{feedDistribution:'MAIN_FEED',targetEntities:[],thirdPartyDistributionChannels:[]},
    content:{media:{id:image,altText:p.image.altText}},
    lifecycleState:'PUBLISHED',isReshareDisabledByAuthor:false};
  return Object.freeze({url:REST_IMAGE_POST_URL,method:'POST' as const,headers,body:JSON.stringify(payload),
    contractOnly:true as const,publicationEnabled:false as const});
}
export type PostObservation=Readonly<{state:'accepted'|'failed'|'unknown';providerId?:string;verified:false;reconciliationRequired:boolean}>;
// Only classify fixture response metadata. Acceptance is not visual/readback
// verification and never constitutes an execution or retry authorization.
export function classifyRestImagePostObservation(status:number,redirected:boolean,restliId:unknown):PostObservation{
  if(redirected===false&&status===201&&typeof restliId==='string'&&/^urn:li:(?:share|ugcPost):[0-9]{1,30}$/.test(restliId))
    return Object.freeze({state:'accepted',providerId:restliId,verified:false,reconciliationRequired:false});
  if(redirected===false&&[400,401,403,404,413,415,422].includes(status)&&(restliId===null||restliId===undefined))
    return Object.freeze({state:'failed',verified:false,reconciliationRequired:false});
  return Object.freeze({state:'unknown',verified:false,reconciliationRequired:true});
}
