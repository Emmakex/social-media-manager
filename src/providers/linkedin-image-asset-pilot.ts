// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Owner-local asset-only transport candidate. NOT registered in any runtime.
// Explicit injected transport, no default fetch, post endpoint, GET readiness
// probe, refresh, automatic retry or publication authorization.
import { createHash } from 'node:crypto';
import { lstat,realpath } from 'node:fs/promises';
import { join,isAbsolute,resolve } from 'node:path';
import { readOwnerEnrollment,reverifyOwnerEnrollment } from './linkedin-enrollment-reader.ts';
import { parseImagePlan,imagePlanHash } from '../core/linkedin-image-plan.ts';
import { REST_IMAGE_CONTRACT_VERSION,prepareRestImageInitializeCandidate,prepareRestImageUploadCandidate,
  classifyRestImageUploadObservation,ImageCapabilityError,prepareProviderIssuedImageUploadCandidate } from './linkedin-rest-image-contract.ts';
import { createAssetPilotBinding,claimAssetPilot,assetPilotDirectory,assertDiagnosticPilotPredecessor,type AssetPilotSlot,type AssetPilotDiagnostic } from '../storage/image-asset-pilot-journal.ts';

// Deterministically generated 256x256 RGB checkerboard; fully decoded during
// fixture preparation, only IHDR/IDAT/IEND, no personal data or metadata.
const fixtureBase64='iVBORw0KGgoAAAANSUhEUgAAAQAAAAEACAIAAADTED8xAAADDUlEQVR42u3UQQ0AMAgEQaRUYiUglWdlVMbxmGQVkBvq9FWweaNgZYIAACAAABAAAAgAAAQAAAIAAAEAgAAAQAAAIAAAEAAACAAABAAAAgAAAQCAAABAAAAgAAAQAAAIAAAEAAACAAABAIAAAEAAACAAAABAAAAgAAAQAAAIAAAEAAACAAABAIAAAEAAACAAABAAAAgAAAQAAAIAAAEAgAAAQAAAIAAAEAAACAAABAAAAgAAAQCAAABAAAAAgBUCAIAAAEAAACAAABAAAAgAAAQAAAIAAAEAgAAAQAAAIAAAEAAACAAABAAAAgAAAQCAAABAAAAgAAAQAAAIAAAEAAACAAABAAAAVggAAAIAAAEAgAAAQAAAIAAAEAAACAAABAAAAgAAAQCAAABAAAAgAAAQAAAIAAAEAAACAAABAIAAAEAAACAAABAAAAgAAAQAAAIAAAAEAAACAAABAIAAAEAAACAAABAAAAgAAAQAAAIAAAEAgAAAQAAAIAAAEAAACAAABAAAAgAAAQCAAABAAAAgAAAQAIsAOEE2LyAbAAAAIAAAEAAACAAABAAAAgAAAQCAAABAAAAgAAAQAAAIAAAEAAACAAABAIAAAEAAACAAABAAAAgAAAQAAAIAAAEAgAAAQAAAIAAAAEAAACAAABAAAAgAAAQAAAIAAAEAgAAAQAAAIAAAEAAACAAABAAAAgAAAQCAAABAAAAgAAAQAAAIAAAEAAACAAABAIAAAEAAAACAFQIAgAAAQAAAIAAAEAAACAAABAAAAgAAAQCAAABAAAAgAAAQAAAIAAAEAAACAAABAIAAAEAAACAAABAAAAgAAAQAAAIAAAEAgEwQAAAEAAACAAABAIAAAEAAACAAABAAAAgAAAQAAAIAAAEAgAAAQAAAIAAAEAAACAAABAAAAgAAAQCAAABAAAAgAAAQAAAIAAAEAAAACAAABAAAAgAAAQCAAABAAAAgAAAQAAAIAAAEAAACAAABAIAAAEAAACAAABAAAAgAAAQAAAIAAAEAgAAAQAAAIAAW9QFlTxvl+OHJCgAAAABJRU5ErkJggg==';
export const ASSET_PILOT_FIXTURE_SHA256='f787048c640e5ce5f2ca88af14bd0f044a85b4452dba9b61f094eff147cc06c9';
function fixture(){
  const b=Buffer.from(fixtureBase64,'base64');
  if(b.length!==838||createHash('sha256').update(b).digest('hex')!==ASSET_PILOT_FIXTURE_SHA256)throw Error('fixture integrity failure');
  return b;
}
const introspection='https://www.linkedin.com/oauth/v2/introspectToken';
const userinfo='https://api.linkedin.com/v2/userinfo';
const rejected=[400,401,403,404,413,415,422];
type State='uploaded-unverified'|'failed'|'unknown';
type Enrollment=Awaited<ReturnType<typeof readOwnerEnrollment>>;
function fresh(expiresAt:number,now:number){
  if(!Number.isSafeInteger(now)||now<=0||!Number.isSafeInteger(expiresAt)||expiresAt<=now||expiresAt-now>900000)
    throw Error('pilot expiry rejected');
}
async function paths(root:string,slot:AssetPilotSlot='original'){
  if(typeof process.getuid!=='function'||!isAbsolute(root)||resolve(root)!==root||await realpath(root)!==root)
    throw Error('unsafe owner root');
  const st=await lstat(root);
  if(!st.isDirectory()||st.uid!==process.getuid()||(st.mode&0o022)!==0)throw Error('unsafe owner root');
  const parent=join(root,'.smm-linkedin-image-pilot');
  const p=await lstat(parent);
  if(!p.isDirectory()||p.uid!==process.getuid()||(p.mode&0o7777)!==0o700||await realpath(parent)!==parent)
    throw Error('unsafe pilot parent');
  return {vault:join(root,'.smm-linkedin-personal'),parent,dir:join(parent,assetPilotDirectory(slot))};
}
function liveTime(e:Enrollment,expiresAt:number,now:number){
  fresh(expiresAt,now);
  if(e.expiresAt<=Math.floor(now/1000)+60)throw Error('token expiry rejected');
}
async function verify(vault:string,expected:Enrollment,send:typeof fetch,now:()=>number){
  let count=0;
  const readOnly:typeof fetch=async(url,init)=>{
    if(init?.redirect!=='error'||init.cache!=='no-store'||
      !(count===0&&url===introspection&&init.method==='POST'||count===1&&url===userinfo&&init.method==='GET'))
      throw Error('verification endpoint denied');
    count++;return send(url,init);
  };
  const actual=await reverifyOwnerEnrollment(vault,readOnly,now);
  if(count!==2||actual.accountId!==expected.accountId||actual.subject!==expected.subject||actual.expiresAt!==expected.expiresAt||
    actual.credentials.clientId!==expected.credentials.clientId||actual.credentials.clientSecret!==expected.credentials.clientSecret||
    actual.credentials.accessToken!==expected.credentials.accessToken)throw Error('enrollment changed');
}
async function boundedJson(r:Response):Promise<unknown>{
  const n=r.headers.get('content-length');
  if(!/^application\/json(?:\s*;|$)/i.test(r.headers.get('content-type')??'')||
    (n!==null&&(!/^\d+$/.test(n)||Number(n)>32768))||!r.body){
    await r.body?.cancel().catch(()=>{});throw Error('registration response rejected');
  }
  const reader=r.body.getReader(),parts:Uint8Array[]=[];let total=0;
  try{
    for(;;){const {done,value}=await reader.read();if(done)break;total+=value.length;
      if(total>32768)throw Error('registration response limit');parts.push(value);}
    return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(parts))) as unknown;
  }finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
}
function imageFrom(raw:unknown){
  if(!raw||typeof raw!=='object'||Array.isArray(raw))return null;
  const v=(raw as Record<string,unknown>).value;
  if(!v||typeof v!=='object'||Array.isArray(v))return null;
  const id=(v as Record<string,unknown>).image;
  return typeof id==='string'&&/^urn:li:image:[A-Za-z0-9_-]{1,128}$/.test(id)?id:null;
}
// Preparation is local-only. A separately reviewed interactive operator wrapper
// must display the binding and obtain independent exact-hash confirmation.
export async function prepareLinkedInAssetPilotCandidate(root:string,expiresAt:number,now=Date.now,slot:AssetPilotSlot='original'){
  const at=now();fresh(expiresAt,at);fixture();
  const p=await paths(root,slot),e=await readOwnerEnrollment(p.vault,now);
  if(slot!=='original')await assertDiagnosticPilotPredecessor(p.parent,e.accountId,ASSET_PILOT_FIXTURE_SHA256,slot);
  liveTime(e,expiresAt,now());
  return createAssetPilotBinding(e.accountId,ASSET_PILOT_FIXTURE_SHA256,expiresAt,slot);
}
type AssetPilotInput={root:string;expiresAt:number;confirmedHash:string;slot?:AssetPilotSlot};
export async function runLinkedInAssetPilotCandidate(input:AssetPilotInput,send:typeof fetch,now=Date.now){
  if(input.slot==='issued-04')throw Error('issued slot requires dedicated controller');
  return runAssetPilot(input,send,now,prepareRestImageUploadCandidate);
}
// Fixed fourth slot, authenticated HTTPS only. No injected clock or exchange.
export async function runLinkedInIssuedCapabilityOwnerCandidate(input:AssetPilotInput){
  if(input.slot!=='issued-04')throw Error('issued slot required');
  const {createIssuedAssetPilotHttpsTransport}=await import('./linkedin-image-asset-https.ts');
  return runAssetPilot(input,createIssuedAssetPilotHttpsTransport(),Date.now,prepareProviderIssuedImageUploadCandidate);
}
// Alternative controller can only use the built-in isolated, fixture-only TLS
// transport. No arbitrary send function, real enrollment or owner CLI option.
export async function runLinkedInIssuedCapabilityLoopbackLab(input:AssetPilotInput,port:number,ca:Buffer,now=Date.now){
  const {assertAssetPilotLoopbackLab,createAssetPilotLoopbackLabTransport}=await import('./linkedin-image-asset-https.ts');
  assertAssetPilotLoopbackLab();
  if(input.slot!==undefined&&input.slot!=='original'&&input.slot!=='issued-04')throw Error('lab slot denied');
  const p=await paths(input.root),e=await readOwnerEnrollment(p.vault,now);
  if(e.credentials.clientId!=='tls-fixture-app'||e.credentials.clientSecret!=='tls-fixture-secret'||
    e.credentials.accessToken!=='tls-fixture-token'||e.subject!=='TLS_FIXTURE_MEMBER')throw Error('non-fixture enrollment denied');
  return runAssetPilot(input,createAssetPilotLoopbackLabTransport(port,ca,now,'issued-capability'),now,prepareProviderIssuedImageUploadCandidate);
}
async function runAssetPilot(input:AssetPilotInput,send:typeof fetch,now:()=>number,prepareUpload:typeof prepareRestImageUploadCandidate){
  // The trusted caller supplies the transport explicitly. This module is never
  // called from MCP, the production runtime, or a CLI in this increment.
  if(typeof send!=='function')throw Error('explicit transport required');
  const {root,expiresAt,confirmedHash,slot='original'}=input;
  fresh(expiresAt,now());
  const {vault,dir}=await paths(root,slot);
  const e=await readOwnerEnrollment(vault,now);
  const bytes=fixture(),binding=createAssetPilotBinding(e.accountId,ASSET_PILOT_FIXTURE_SHA256,expiresAt,slot);
  const identity=Object.freeze({clientId:e.credentials.clientId,subject:e.subject});
  const plan=parseImagePlan({schema:'linkedin-single-image-v1',workspaceId:'smm-owner-workspace',
    draftId:'42345678-1234-4234-8234-123456789abc',planId:'52345678-1234-4234-8234-123456789abc',
    accountId:e.accountId,revision:1,text:'Synthetic asset-only fixture; never publish',visibility:'PUBLIC',expiresAt,
    image:{assetId:'62345678-1234-4234-8234-123456789abc',sha256:ASSET_PILOT_FIXTURE_SHA256,
      byteLength:bytes.length,mime:'image/png',width:256,height:256,altText:'Synthetic checkerboard'}});
  const approvedHash=imagePlanHash(plan),base={plan,approvedHash,bytes,identity};
  liveTime(e,expiresAt,now());
  const init=prepareRestImageInitializeCandidate(base,now());
  const journal=await claimAssetPilot(dir,binding,confirmedHash,now());
  let knownImage:string|null=null;
  let diagnostic:AssetPilotDiagnostic='INITIAL_TIME';
  async function execute():Promise<State>{
    liveTime(e,expiresAt,now());
    diagnostic='INITIAL_IDENTITY';
    await verify(vault,e,send,now);
    diagnostic='INITIAL_TIME';
    liveTime(e,expiresAt,now());
    diagnostic='INITIAL_JOURNAL';
    await journal.initializing(now());
    diagnostic='INITIAL_TIME';
    liveTime(e,expiresAt,now());
    diagnostic='REGISTRATION_REQUEST';
    const r=await send(init.url,{method:'POST',headers:{...init.headers,authorization:'Bearer '+e.credentials.accessToken,
      accept:'application/json'},body:init.body,redirect:'error',cache:'no-store',signal:AbortSignal.timeout(10000)});
    if(r.redirected||r.status!==200){
      await r.body?.cancel().catch(()=>{});
      const denied=!r.redirected&&rejected.includes(r.status);
      diagnostic=denied?'REGISTRATION_REJECTED':'REGISTRATION_UNCONFIRMED';
      return denied?'failed':'unknown';
    }
    diagnostic='REGISTRATION_RESPONSE';
    const observation=await boundedJson(r);
    const image=imageFrom(observation);if(!image)return 'unknown';
    knownImage=image;
    const observedAt=now();
    // Persist returned ID even if the request crossed the expiry boundary.
    // It is evidence of a possible orphan, not new authority to upload.
    diagnostic='REGISTERED_JOURNAL';
    await journal.registered(image,observedAt);
    diagnostic='POST_REGISTER_TIME';
    liveTime(e,expiresAt,now());
    // Validate destination before doing any further identity calls.
    diagnostic='FIRST_UPLOAD_VALIDATION';
    prepareUpload({...base,initialization:{planId:plan.planId,hash:approvedHash,
      accountId:e.accountId,imageSha256:ASSET_PILOT_FIXTURE_SHA256,version:REST_IMAGE_CONTRACT_VERSION,
      observedAt,body:observation}},now());
    diagnostic='SECOND_IDENTITY';
    await verify(vault,e,send,now);
    diagnostic='POST_IDENTITY_TIME';
    liveTime(e,expiresAt,now());
    diagnostic='FINAL_UPLOAD_VALIDATION';
    const put=prepareUpload({...base,initialization:{planId:plan.planId,hash:approvedHash,
      accountId:e.accountId,imageSha256:ASSET_PILOT_FIXTURE_SHA256,version:REST_IMAGE_CONTRACT_VERSION,
      observedAt,body:observation}},now());
    diagnostic='UPLOAD_JOURNAL';
    await journal.uploading(now());
    diagnostic='FINAL_UPLOAD_TIME';
    liveTime(e,expiresAt,now());
    if(put.uploadUrlExpiresAt<=now()||put.image!==image)throw Error('upload capability expired');
    diagnostic='UPLOAD_REQUEST';
    const u=await send(put.url,{method:'PUT',headers:{...put.headers,authorization:'Bearer '+e.credentials.accessToken},
      body:new Uint8Array(put.body),redirect:'error',cache:'no-store',signal:AbortSignal.timeout(15000)});
    await u.body?.cancel().catch(()=>{});
    const observed=classifyRestImageUploadObservation(u.status,u.redirected).state as State;
    diagnostic=observed==='uploaded-unverified'?'UPLOAD_ACCEPTED_UNVERIFIED':observed==='failed'?'UPLOAD_REJECTED':'UPLOAD_UNCONFIRMED';
    return observed;
  }
  let state:State;
  try{state=await execute();}catch(e){state='unknown';if(e instanceof ImageCapabilityError)diagnostic=slot==='compatibility-03'&&e.pathShape?e.pathShape:e.code;}
  try{return Object.freeze({...await journal.finish(state,now(),diagnostic),journalConfirmed:true as const,diagnostic});}
  catch{return Object.freeze({hash:binding.hash,stage:'unknown' as const,image:knownImage,state:'unknown' as const,
    readinessVerified:false,publicationEnabled:false,reconciliationRequired:true,retryAllowed:false,diagnostic:'OUTCOME_JOURNAL' as const,journalConfirmed:false as const});}
}
