// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Offline one-shot asset pilot journal. No provider transport, credentials or post creation.
// A trusted private owner directory is required. Never reset a claim to retry.
import { constants as C } from 'node:fs';
import { lstat,realpath,mkdir,open,readdir } from 'node:fs/promises';
import { dirname,join,resolve,basename,isAbsolute } from 'node:path';
import { createHash } from 'node:crypto';

const schema='rest-image-asset-pilot-v1';
const diagnosticSchema='rest-image-asset-pilot-diagnostic-02-v1';
const compatibilitySchema='rest-image-asset-pilot-compatibility-03-v1';
const issuedSchema='rest-image-asset-pilot-issued-04-v1';
export type AssetPilotSlot='original'|'diagnostic-02'|'compatibility-03'|'issued-04';
export function assetPilotDirectory(slot:AssetPilotSlot){
  if(slot==='original')return 'image-asset-pilot';
  if(slot==='diagnostic-02')return 'image-asset-pilot-diagnostic-02';
  if(slot==='compatibility-03')return 'image-asset-pilot-compatibility-03';
  if(slot==='issued-04')return 'image-asset-pilot-issued-04';
  throw Error('unknown pilot slot');
}
function schemaForSlot(slot:AssetPilotSlot){
  assetPilotDirectory(slot);
  return slot==='original'?schema:slot==='diagnostic-02'?diagnosticSchema:slot==='compatibility-03'?compatibilitySchema:issuedSchema;
}
function slotForSchema(value:unknown):AssetPilotSlot{
  if(value===schema)return 'original';
  if(value===diagnosticSchema)return 'diagnostic-02';
  if(value===compatibilitySchema)return 'compatibility-03';
  if(value===issuedSchema)return 'issued-04';
  throw Error('unknown pilot schema');
}
const diagnosticCodes=[
  'CAPABILITY_URL_INVALID','CAPABILITY_EXPIRY_INVALID','CAPABILITY_EXPIRED','CAPABILITY_ORIGIN_DENIED',
  'CAPABILITY_URL_NONCANONICAL','CAPABILITY_PATH_DENIED','CAPABILITY_SYNC_DENIED',
  'PATH_PREFIX_DENIED','PATH_SEGMENT_COUNT_DENIED','PATH_ID_MISMATCH','PATH_ARTIFACT_DENIED','PATH_INDEX_DENIED',
  'INITIAL_IDENTITY','INITIAL_TIME','INITIAL_JOURNAL','REGISTRATION_REQUEST','REGISTRATION_REJECTED',
  'REGISTRATION_UNCONFIRMED','REGISTRATION_RESPONSE','REGISTERED_JOURNAL','POST_REGISTER_TIME',
  'FIRST_UPLOAD_VALIDATION','SECOND_IDENTITY','POST_IDENTITY_TIME','FINAL_UPLOAD_VALIDATION',
  'UPLOAD_JOURNAL','FINAL_UPLOAD_TIME','UPLOAD_REQUEST','UPLOAD_REJECTED','UPLOAD_UNCONFIRMED',
  'UPLOAD_ACCEPTED_UNVERIFIED','OUTCOME_JOURNAL'
] as const;
export type AssetPilotDiagnostic=typeof diagnosticCodes[number];
function validDiagnostic(value:unknown):value is AssetPilotDiagnostic{
  return typeof value==='string'&&(diagnosticCodes as readonly string[]).includes(value);
}
const hex=/^[a-f0-9]{64}$/;
const urn=/^urn:li:image:[A-Za-z0-9_-]{1,128}$/;
const version='202610';
const files=['01-claim.json','02-initializing.json','03-registered.json','04-uploading.json','05-outcome.json'];
type State='uploaded-unverified'|'failed'|'unknown';
type Binding=Readonly<{schema:typeof schema|typeof diagnosticSchema|typeof compatibilitySchema|typeof issuedSchema;version:typeof version;accountId:string;imageSha256:string;expiresAt:number;hash:string}>;
type Event={schema:typeof schema|typeof diagnosticSchema|typeof compatibilitySchema|typeof issuedSchema;hash:string;at:number;stage:'claimed'|'initializing'|'registered'|'uploading'|'outcome';image?:string;state?:State;diagnostic?:AssetPilotDiagnostic};
function positive(n:unknown):n is number{return typeof n==='number'&&Number.isSafeInteger(n)&&n>0;}
function object(v:unknown){if(!v||typeof v!=='object'||Array.isArray(v))throw Error('invalid journal object');return v as Record<string,unknown>;}
function exact(v:Record<string,unknown>,keys:string[]){if(Object.keys(v).length!==keys.length||keys.some(k=>!Object.hasOwn(v,k)))throw Error('invalid journal fields');}
function hashBinding(v:Omit<Binding,'hash'>){return createHash('sha256').update(JSON.stringify([v.schema,v.version,v.accountId,v.imageSha256,v.expiresAt])).digest('hex');}
export function createAssetPilotBinding(accountId:string,imageSha256:string,expiresAt:number,slot:AssetPilotSlot='original'):Binding{
  if(!/^linkedin-personal:[a-f0-9]{64}$/.test(accountId)||!hex.test(imageSha256)||!positive(expiresAt))throw Error('invalid pilot binding');
  const v={schema:schemaForSlot(slot),version,accountId,imageSha256,expiresAt} as const;
  return Object.freeze({...v,hash:hashBinding(v)});
}
function parseBinding(raw:unknown):Binding{
  const v=object(raw);exact(v,['schema','version','accountId','imageSha256','expiresAt','hash']);
  if((v.schema!==schema&&v.schema!==diagnosticSchema&&v.schema!==compatibilitySchema&&v.schema!==issuedSchema)||v.version!==version||typeof v.accountId!=='string'||typeof v.imageSha256!=='string'||!positive(v.expiresAt))throw Error('invalid binding');
  const b=createAssetPilotBinding(v.accountId,v.imageSha256,v.expiresAt,slotForSchema(v.schema));
  if(v.hash!==b.hash)throw Error('binding digest mismatch');return b;
}
async function privateDir(dir:string){
  if(typeof process.getuid!=='function'||!isAbsolute(dir)||resolve(dir)!==dir)throw Error('invalid journal path');
  const s=await lstat(dir);
  if(!s.isDirectory()||s.uid!==process.getuid()||(s.mode&0o7777)!==0o700||await realpath(dir)!==dir)throw Error('unsafe pilot directory');
}
async function sync(dir:string){const f=await open(dir,C.O_RDONLY|C.O_DIRECTORY|C.O_NOFOLLOW);try{await f.sync();}finally{await f.close();}}
async function persist(dir:string,name:string,value:unknown){
  await privateDir(dir);
  const f=await open(join(dir,name),C.O_WRONLY|C.O_CREAT|C.O_EXCL|C.O_NOFOLLOW,0o600);
  try{await f.writeFile(JSON.stringify(value)+'\n');await f.sync();}finally{await f.close();}
  await sync(dir);
}
async function read(dir:string,name:string){
  const f=await open(join(dir,name),C.O_RDONLY|C.O_NOFOLLOW|C.O_NONBLOCK);
  try{
    const s=await f.stat();if(!s.isFile()||s.uid!==process.getuid?.()||(s.mode&0o7777)!==0o600||s.nlink!==1||s.size>4096)throw Error('unsafe pilot record');
    const buf=Buffer.alloc(4097);let n=0;while(n<buf.length){const r=await f.read(buf,n,buf.length-n,n);if(!r.bytesRead)break;n+=r.bytesRead;}
    if(n!==s.size||n>4096)throw Error('invalid pilot record length');
    return JSON.parse(buf.subarray(0,n).toString('utf8')) as unknown;
  }finally{await f.close();}
}
function event(raw:unknown,b:Binding,stage:Event['stage'],last:number,priorImage?:string):Event{
  const v=object(raw);
  exact(v,['schema','hash','at','stage',...(stage==='registered'||stage==='uploading'||(stage==='outcome'&&priorImage)?['image']:[]),...(stage==='outcome'?['state',...(b.schema!==schema?['diagnostic']:[])]:[])]);
  if(v.schema!==b.schema||v.hash!==b.hash||v.stage!==stage||!positive(v.at)||v.at<last)throw Error('invalid pilot event');
  if(stage==='registered'||stage==='uploading'||(stage==='outcome'&&priorImage)){
    if(typeof v.image!=='string'||!urn.test(v.image)||(priorImage&&v.image!==priorImage))throw Error('invalid pilot image binding');
  }
  if(stage==='outcome'&&(!['uploaded-unverified','failed','unknown'].includes(String(v.state))||
    (b.schema!==schema&&!validDiagnostic(v.diagnostic))))throw Error('invalid outcome');
  return v as Event;
}
async function inspect(dir:string){
  await privateDir(dir);
  const names=await readdir(dir);
  if(names.some(n=>!files.includes(n))||!names.includes(files[0]))throw Error('unexpected journal inventory');
  const claim=object(await read(dir,files[0]));exact(claim,['binding','at']);
  const b=parseBinding(claim.binding);
  if(basename(dir)!==assetPilotDirectory(slotForSchema(b.schema)))throw Error('journal slot mismatch');
  if(!positive(claim.at)||claim.at>=b.expiresAt)throw Error('invalid claim time');
  let last=claim.at,stage:Event['stage']='claimed',image:string|undefined,state:State|undefined,diagnostic:AssetPilotDiagnostic|undefined;
  const phases=['initializing','registered','uploading'] as const;
  for(let i=0;i<phases.length;i++){
    if(!names.includes(files[i+1])){
      if(files.slice(i+2,4).some(n=>names.includes(n)))throw Error('journal stage gap');
      break;
    }
    const e=event(await read(dir,files[i+1]),b,phases[i],last,image);
    // Recording a late provider acknowledgement is not a new provider write.
    if(e.stage!=='registered'&&e.at>=b.expiresAt)throw Error('expired write stage');
    last=e.at;stage=e.stage;image=e.image??image;
  }
  if(names.includes(files[4])){
    const e=event(await read(dir,files[4]),b,'outcome',last,image);
    if(e.state==='uploaded-unverified'&&stage!=='uploading')throw Error('missing upload stage');
    last=e.at;stage=e.stage;state=e.state;diagnostic=e.diagnostic;
  }
  return {binding:b,last,stage,image,state,diagnostic,uploadStarted:names.includes(files[3])};
}
export async function inspectAssetPilotJournal(dir:string){
  const r=await inspect(dir);
  return Object.freeze({hash:r.binding.hash,stage:r.stage,image:r.image??null,state:r.state??'unknown',
    readinessVerified:false,publicationEnabled:false,reconciliationRequired:r.state!=='failed'||r.image!==undefined,retryAllowed:false,
    ...(r.diagnostic?{diagnostic:r.diagnostic}:{})});
}
// The only second slot is conditional on the original intact terminal claim
// for the same owner/fixture, with a known image and no upload transition.
export async function assertDiagnosticPilotPredecessor(parent:string,accountId:string,imageSha256:string,slot:AssetPilotSlot='diagnostic-02'){
  await privateDir(parent);
  const old=await inspect(join(parent,assetPilotDirectory('original')));
  if(old.binding.schema!==schema||old.binding.accountId!==accountId||old.binding.imageSha256!==imageSha256||
    old.stage!=='outcome'||old.state!=='unknown'||!old.image||old.uploadStarted)
    throw Error('original pre-upload outcome required');
  if(slot==='compatibility-03'||slot==='issued-04'){
    const second=await inspect(join(parent,assetPilotDirectory('diagnostic-02')));
    if(second.binding.schema!==diagnosticSchema||second.binding.accountId!==accountId||second.binding.imageSha256!==imageSha256||
      second.stage!=='outcome'||second.state!=='unknown'||!second.image||second.uploadStarted||second.diagnostic!=='CAPABILITY_PATH_DENIED')
      throw Error('diagnostic pre-upload path denial required');
    if(slot==='issued-04'){
      const third=await inspect(join(parent,assetPilotDirectory('compatibility-03')));
      if(third.binding.schema!==compatibilitySchema||third.binding.accountId!==accountId||third.binding.imageSha256!==imageSha256||
        third.stage!=='outcome'||third.state!=='unknown'||!third.image||third.uploadStarted||third.diagnostic!=='PATH_SEGMENT_COUNT_DENIED')
        throw Error('compatibility pre-upload segment denial required');
    }
  }else if(slot!=='diagnostic-02')throw Error('invalid successor slot');
}
export async function claimAssetPilot(dir:string,raw:Binding,confirmedHash:string,now:number){
  const b=parseBinding(raw);
  if(b.hash!==confirmedHash||!positive(now)||now>=b.expiresAt||basename(dir)!==assetPilotDirectory(slotForSchema(b.schema)))throw Error('pilot confirmation rejected');
  const parent=dirname(dir);await privateDir(parent);
  if(b.schema!==schema)await assertDiagnosticPilotPredecessor(parent,b.accountId,b.imageSha256,slotForSchema(b.schema));
  // One directory per owner-local fixture, permanently retained; no overwrite.
  await mkdir(dir,{mode:0o700});await sync(parent);
  await persist(dir,files[0],{binding:b,at:now});
  // A claim handle is not re-openable. Reject overlapping operations even within
  // its single trusted process. After any failed write/transition, stop using it.
  let busy=false,blocked=false;
  async function once<T>(fn:()=>Promise<T>):Promise<T>{
    if(busy||blocked)throw Error('pilot handle unavailable');
    busy=true;
    try{return await fn();}catch(e){blocked=true;throw e;}finally{busy=false;}
  }
  return Object.freeze({
    async initializing(at:number){await once(()=>advance('claimed','initializing',at));},
    async registered(image:string,at:number){await once(()=>advance('initializing','registered',at,image));},
    async uploading(at:number){await once(()=>advance('registered','uploading',at));},
    async finish(state:State,at:number,diagnostic?:AssetPilotDiagnostic){return once(async()=>{
      const r=await inspect(dir);
      if(r.binding.hash!==b.hash||r.stage==='outcome'||!positive(at)||at<r.last||
        !['uploaded-unverified','failed','unknown'].includes(state)||(state==='uploaded-unverified'&&r.stage!=='uploading'))throw Error('invalid pilot outcome');
      if(b.schema!==schema&&!validDiagnostic(diagnostic))throw Error('fixed diagnostic required');
      await persist(dir,files[4],{schema:b.schema,hash:b.hash,stage:'outcome',at,...(r.image?{image:r.image}:{}),state,
        ...(b.schema!==schema?{diagnostic}:{})});
      const receipt=await inspectAssetPilotJournal(dir);blocked=true;return receipt;
    });}
  });
  async function advance(expected:Event['stage'],next:Event['stage'],at:number,newImage?:string){
    const r=await inspect(dir);
    if(r.binding.hash!==b.hash||r.stage!==expected||!positive(at)||at<r.last||(next!=='registered'&&at>=b.expiresAt))throw Error('invalid pilot transition');
    const image=newImage??r.image;
    if((next==='registered'||next==='uploading')&&(!image||!urn.test(image)))throw Error('invalid registered image');
    const index=next==='initializing'?1:next==='registered'?2:3;
    await persist(dir,files[index],{schema:b.schema,hash:b.hash,stage:next,at,...(image?{image}:{})});
  }
}

// Internal read-only binding for the separately authorized readiness check.
// Do not expose the account or image identifier to MCP or terminal output.
export async function readIssuedUploadBinding(parent:string,accountId:string,imageSha256:string){
  await assertDiagnosticPilotPredecessor(parent,accountId,imageSha256,'issued-04');
  const r=await inspect(join(parent,assetPilotDirectory('issued-04')));
  if(r.binding.schema!==issuedSchema||r.binding.accountId!==accountId||r.binding.imageSha256!==imageSha256||
    r.stage!=='outcome'||r.state!=='uploaded-unverified'||r.diagnostic!=='UPLOAD_ACCEPTED_UNVERIFIED'||!r.uploadStarted||!r.image)
    throw Error('accepted issued upload required');
  return Object.freeze({image:r.image,hash:r.binding.hash,uploadedAt:r.last});
}
