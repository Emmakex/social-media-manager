// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Pure offline video wire-contract candidate. No network, credentials or runtime wiring.
export const VIDEO_VERSION='202610';
export const VIDEO_MAX_BYTES=20*1024*1024;
const PART_MAX=4*1024*1024;
// Explicit offline profile; the existing default stays unchanged. No runtime
// may infer an expanded policy from a provider response or attachment size.
export const VIDEO_LARGE_OFFLINE_MAX_BYTES=160*1024*1024;
export type VideoContractProfile='small-offline'|'large-offline';
function maxBytes(profile:VideoContractProfile):number{
  if(profile==='small-offline')return VIDEO_MAX_BYTES;
  if(profile==='large-offline')return VIDEO_LARGE_OFFLINE_MAX_BYTES;
  return reject();
}
const headers=Object.freeze({'content-type':'application/json','linkedin-version':VIDEO_VERSION,'x-restli-protocol-version':'2.0.0'});
const api='https://api.linkedin.com/rest/videos';
function reject():never{throw Error('VIDEO_CONTRACT_REJECTED');}
function record(v:unknown):Record<string,unknown>{
  if(!v||typeof v!=='object'||Array.isArray(v)||Object.getPrototypeOf(v)!==Object.prototype)reject();
  return v as Record<string,unknown>;
}
function integer(v:unknown,min:number,max:number):number{
  if(typeof v!=='number'||!Number.isSafeInteger(v)||v<min||v>max)reject();
  return v;
}
function videoUrn(v:unknown):string{
  if(typeof v!=='string'||!/^urn:li:video:[A-Za-z0-9_-]{1,128}$/.test(v))reject();
  return v;
}
function personalUrn(v:string):string{
  if(!/^urn:li:person:[A-Za-z0-9_-]{1,128}$/.test(v))reject();
  return v;
}
function boundedOpaque(v:unknown,max:number):string{
  if(typeof v!=='string'||v.length>max||/[\x00-\x20\x7f]/.test(v))reject();
  return v;
}
function capability(v:unknown):string{
  const raw=boundedOpaque(v,8192);
  if(/[\\#]/.test(raw))reject();
  let u:URL;
  try{u=new URL(raw);}catch{reject();}
  if(u.href!==raw||u.origin!=='https://www.linkedin.com'||u.username||u.password||!u.search)reject();
  if(!u.pathname.startsWith('/dms-uploads/'))reject();
  if(u.pathname.slice('/dms-uploads/'.length).split('/').some(s=>! /^[A-Za-z0-9._~-]+$/.test(s)||s==='.'||s==='..'))reject();
  if(/%(?![0-9a-f]{2})|%(?:0[0-9a-f]|1[0-9a-f]|7f)/i.test(u.search))reject();
  return raw;
}
function jsonRequest(url:string,body:unknown){
  return Object.freeze({url,method:'POST' as const,headers,body:JSON.stringify(body),contractOnly:true as const,publicationEnabled:false as const});
}
export function prepareVideoInitializeCandidate(owner:string,byteLength:number,profile:VideoContractProfile='small-offline'){
  return jsonRequest(api+'?action=initializeUpload',{initializeUploadRequest:{
    owner:personalUrn(owner),fileSizeBytes:integer(byteLength,1,maxBytes(profile)),uploadCaptions:false,uploadThumbnail:false}});
}
export type VideoPart=Readonly<{firstByte:number;lastByte:number;uploadUrl:string}>;
export function parseVideoInitialization(raw:unknown,byteLength:number,now:number,profile:VideoContractProfile='small-offline'){
  integer(byteLength,1,maxBytes(profile));integer(now,1,Number.MAX_SAFE_INTEGER-1);
  const v=record(record(raw).value);
  const video=videoUrn(v.video),expiresAt=integer(v.uploadUrlsExpireAt,now+1,Number.MAX_SAFE_INTEGER);
  const uploadToken=boundedOpaque(v.uploadToken,8192);
  if(!Array.isArray(v.uploadInstructions)||v.uploadInstructions.length<1||v.uploadInstructions.length>64)reject();
  const parts:VideoPart[]=[];const urls=new Set<string>();let next=0;
  for(const rawPart of v.uploadInstructions){
    const p=record(rawPart);
    const firstByte=integer(p.firstByte,0,byteLength-1),lastByte=integer(p.lastByte,firstByte,byteLength-1);
    const uploadUrl=capability(p.uploadUrl);
    // Require canonical provider order, contiguous coverage, unique URLs and bounded parts.
    if(firstByte!==next||lastByte-firstByte+1>PART_MAX||urls.has(uploadUrl))reject();
    urls.add(uploadUrl);parts.push(Object.freeze({firstByte,lastByte,uploadUrl}));next=lastByte+1;
  }
  if(next!==byteLength)reject();
  return Object.freeze({video,expiresAt,uploadToken,byteLength,parts:Object.freeze(parts)});
}
// Only synthetic observations are supported. Future runtime must bind authenticated
// initializer response and byte digests to an exclusive durable claim before each PUT.
export function prepareVideoPartCandidate(raw:unknown,bytes:Uint8Array,index:number,now:number,profile:VideoContractProfile='small-offline'){
  const init=parseVideoInitialization(raw,bytes.byteLength,now,profile);
  const p=init.parts[integer(index,0,init.parts.length-1)];
  return Object.freeze({url:p.uploadUrl,method:'PUT' as const,headers:Object.freeze({'content-type':'application/octet-stream'}),
    body:Buffer.from(bytes.subarray(p.firstByte,p.lastByte+1)),contractOnly:true as const,publicationEnabled:false as const});
}
export type PartObservation=Readonly<{index:number;status:number;redirected:boolean;etag:unknown}>;
function partId(v:unknown):string{
  const raw=boundedOpaque(v,4096);
  const id=raw.startsWith('"')&&raw.endsWith('"')?raw.slice(1,-1):raw;
  if(!/^[A-Za-z0-9_./~+=-]{1,4096}$/.test(id))reject();
  return id;
}
export function prepareVideoFinalizeCandidate(raw:unknown,byteLength:number,observations:readonly PartObservation[],now:number,profile:VideoContractProfile='small-offline'){
  const init=parseVideoInitialization(raw,byteLength,now,profile);
  if(observations.length!==init.parts.length)reject();
  const ids:string[]=[];
  for(let i=0;i<observations.length;i++){
    const o=observations[i];
    // Conservative candidate: accept only HTTP 200/201 with exact ordered part IDs.
    if(!o||o.index!==i||o.redirected!==false||![200,201].includes(o.status))reject();
    const id=partId(o.etag);if(ids.includes(id))reject();ids.push(id);
  }
  return jsonRequest(api+'?action=finalizeUpload',{finalizeUploadRequest:{video:init.video,uploadToken:init.uploadToken,uploadedPartIds:ids}});
}
export function classifyVideoAvailability(input:{video:string;owner:string;status:number;redirected:boolean;body:unknown}){
  try{
    videoUrn(input.video);personalUrn(input.owner);
    if(input.status!==200||input.redirected!==false)return 'unknown';
    const v=record(input.body);if(v.id!==input.video||v.owner!==input.owner)return 'unknown';
    if(v.status==='AVAILABLE')return 'available';
    if(v.status==='PROCESSING_FAILED')return 'failed';
    if(v.status==='PROCESSING'||v.status==='WAITING_UPLOAD')return 'pending';
    return 'unknown';
  }catch{return 'unknown';}
}
// No Posts request builder in this first slice. Availability observations do not
// authorize publication. App entitlement and actual authenticated GET are unverified.
