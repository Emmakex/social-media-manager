// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Owner-only read-only candidate; never create an asset, download media or post.
import { createHash } from 'node:crypto';
import { constants as C } from 'node:fs';
import { lstat,realpath,mkdir,open,readdir } from 'node:fs/promises';
import { join,isAbsolute,resolve } from 'node:path';
import { readOwnerEnrollment,reverifyOwnerEnrollment } from './linkedin-enrollment-reader.ts';
import { readIssuedUploadBinding } from '../storage/image-asset-pilot-journal.ts';
import { ASSET_PILOT_FIXTURE_SHA256 } from './linkedin-image-asset-pilot.ts';
import { classifyRestImageAvailability } from './linkedin-rest-image-contract.ts';
import { createImageReadinessHttpsTransport,createVersionedImageReadinessHttpsTransport } from './linkedin-image-asset-https.ts';

const schema='image-readiness-01-v1';
const mode='legacy-headerless-candidate';
const schema02='image-readiness-02-v1',mode02='versioned-202610-diagnostic';
type Mode=typeof mode|typeof mode02;
type Slot='01'|'02';
type Receipt=Readonly<{state:'available'|'pending'|'failed'|'unknown'|'denied';httpStatus:number|null;
  readinessVerified:boolean;publicationEnabled:false;retryAllowed:false;imageGetAttempted:boolean;diagnostic:string}>;
const digest=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
async function context(root:string,now:()=>number,slot:Slot){
  if(!isAbsolute(root)||resolve(root)!==root||await realpath(root)!==root)throw Error('invalid root');
  const st=await lstat(root);
  if(!st.isDirectory()||st.uid!==process.getuid?.()||(st.mode&0o022)!==0)throw Error('unsafe root');
  const vault=join(root,'.smm-linkedin-personal'),parent=join(root,'.smm-linkedin-image-pilot');
  const e=await readOwnerEnrollment(vault,now);
  const binding=await readIssuedUploadBinding(parent,e.accountId,ASSET_PILOT_FIXTURE_SHA256);
  if(binding.uploadedAt>now())throw Error('invalid upload time');
  return {vault,parent,e,binding,dir:join(parent,'image-readiness-'+slot)};
}
async function absent(dir:string){
  try{await lstat(dir);}catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')return;throw e;}
  throw Error('readiness claim already exists');
}
async function sync(dir:string){
  const f=await open(dir,C.O_RDONLY|C.O_DIRECTORY|C.O_NOFOLLOW);try{await f.sync();}finally{await f.close();}
}
async function persist(dir:string,name:string,value:unknown){
  const f=await open(join(dir,name),C.O_WRONLY|C.O_CREAT|C.O_EXCL|C.O_NOFOLLOW,0o600);
  try{await f.writeFile(JSON.stringify(value)+'\n');await f.sync();}finally{await f.close();}
  await sync(dir);
}
async function json(r:Response){
  if(!r.body||!/^application\/json(?:\s*;|$)/i.test(r.headers.get('content-type')??'')||
    Number(r.headers.get('content-length')??0)>65536){await r.body?.cancel().catch(()=>{});throw Error('invalid response');}
  const reader=r.body.getReader(),chunks:Uint8Array[]=[];let size=0;
  try{for(;;){const x=await reader.read();if(x.done)break;size+=x.value.length;if(size>65536)throw Error('response too large');chunks.push(x.value);}
    return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks))) as unknown;
  }catch{await reader.cancel().catch(()=>{});throw Error('invalid response');}finally{reader.releaseLock();}
}
type Input=Readonly<{root:string;sourceCommit:string;runtimeSha256:string}>;
type Review=Readonly<{mode:Mode;sourceCommit:string;runtimeSha256:string;expiresAt:number;confirmation:string}>;
type Confirm=(review:Review)=>Promise<string>;
type Factory=(image:string)=>typeof fetch;
// Explicit factory for closed synthetic tests. Owner CLI uses the fixed factory.
export async function runImageReadinessCandidate(input:Input,confirm:Confirm,factory:Factory,now=Date.now){
  return runReadiness(input,confirm,factory,now,'01');
}
export async function runVersionedImageReadinessCandidate(input:Input,confirm:Confirm,factory:Factory,now=Date.now){
  return runReadiness(input,confirm,factory,now,'02');
}
// All previous records must be intact and match the actual accepted upload.
// v1 digest did not persist the source pins separately; the reviewed v1 source
// and runtime are fixed here, so recompute against the exact old claim expiry.
async function readReadinessRecords(dir:string){
  const st=await lstat(dir);
  if(!st.isDirectory()||st.uid!==process.getuid?.()||(st.mode&0o7777)!==0o700||await realpath(dir)!==dir)throw Error('unsafe predecessor');
  const names=(await readdir(dir)).sort();
  if(names.join(',')!=='01-claim.json,02-get-started.json,03-outcome.json')throw Error('predecessor inventory denied');
  async function record(name:string){
    const f=await open(join(dir,name),C.O_RDONLY|C.O_NOFOLLOW|C.O_NONBLOCK);
    try{const x=await f.stat();if(!x.isFile()||x.uid!==process.getuid?.()||(x.mode&0o7777)!==0o600||x.nlink!==1||x.size>4096)throw Error('unsafe record');
      const buf=Buffer.alloc(4097);let n=0;while(n<buf.length){const r=await f.read(buf,n,buf.length-n,n);if(!r.bytesRead)break;n+=r.bytesRead;}
      if(n!==x.size||n>4096)throw Error('record length');
      const v:unknown=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(buf.subarray(0,n)));
      if(!v||typeof v!=='object'||Array.isArray(v))throw Error('record shape');return v as Record<string,unknown>;
    }finally{await f.close();}
  }
  return {a:await record(names[0]),b:await record(names[1]),d:await record(names[2])};
}
async function predecessor(c:Awaited<ReturnType<typeof context>>){
  const {a,b,d}=await readReadinessRecords(join(c.parent,'image-readiness-01'));
  const exact=(v:Record<string,unknown>,keys:string)=>Object.keys(v).sort().join(',')===keys;
  const time=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>0;
  if(!exact(a,'at,bindingDigest,expiresAt,mode,schema')||!exact(b,'at,bindingDigest,schema')||!exact(d,'at,bindingDigest,receipt,schema')||
    a.schema!==schema||b.schema!==schema||d.schema!==schema||a.mode!==mode||!time(a.at)||!time(a.expiresAt)||!time(b.at)||!time(d.at)||
    a.at<c.binding.uploadedAt||a.at>=a.expiresAt||b.at<a.at||b.at>=a.expiresAt||d.at<b.at)throw Error('predecessor invalid');
  const expected=digest([schema,mode,c.binding.hash,c.binding.image,c.e.accountId,'5571081a41cf8eb75cdf1db87c51fddf00d270c0','33a44002e9325102d5c6b62ded489d780fa5de598991538bc3c83187718ce48f',a.expiresAt]);
  if(a.bindingDigest!==expected||b.bindingDigest!==expected||d.bindingDigest!==expected)throw Error('predecessor binding denied');
  const rec=d.receipt;
  if(!rec||typeof rec!=='object'||Array.isArray(rec))throw Error('predecessor receipt denied');
  const v=rec as Record<string,unknown>;
  if(!exact(v,'diagnostic,httpStatus,imageGetAttempted,publicationEnabled,readinessVerified,retryAllowed,state')||v.state!=='unknown'||v.httpStatus!==400||v.diagnostic!=='GET_NON_SUCCESS'||v.imageGetAttempted!==true||v.readinessVerified!==false||v.publicationEnabled!==false||v.retryAllowed!==false)throw Error('prior HTTP 400 required');
  return digest([a,b,d]);
}

// Historical evidence only. A successful past GET is NOT fresh availability
// and cannot authorize a post. Recompute the v2 digest against its exact pins.
export async function inspectVerifiedIssuedReadiness(root:string,now=Date.now){
  const c=await context(root,now,'02');
  const prior=await predecessor(c);
  const {a,b,d}=await readReadinessRecords(c.dir);
  const exact=(v:Record<string,unknown>,keys:string)=>Object.keys(v).sort().join(',')===keys;
  const time=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>0;
  if(!exact(a,'at,bindingDigest,expiresAt,mode,schema')||!exact(b,'at,bindingDigest,schema')||!exact(d,'at,bindingDigest,receipt,schema')||
    a.schema!==schema02||b.schema!==schema02||d.schema!==schema02||a.mode!==mode02||!time(a.at)||!time(a.expiresAt)||!time(b.at)||!time(d.at)||
    a.at<c.binding.uploadedAt||a.at>=a.expiresAt||b.at<a.at||b.at>=a.expiresAt||d.at<b.at||d.at>now())throw Error('readiness evidence invalid');
  const expected=digest([schema02,mode02,c.binding.hash,c.binding.image,c.e.accountId,'feb69c50a891abd6da83d76cfd61c67e43a7b60a','33a44002e9325102d5c6b62ded489d780fa5de598991538bc3c83187718ce48f',a.expiresAt,prior]);
  if(a.bindingDigest!==expected||b.bindingDigest!==expected||d.bindingDigest!==expected)throw Error('readiness evidence binding denied');
  const rec=d.receipt;
  if(!rec||typeof rec!=='object'||Array.isArray(rec))throw Error('readiness receipt denied');
  const v=rec as Record<string,unknown>;
  if(!exact(v,'diagnostic,httpStatus,imageGetAttempted,publicationEnabled,readinessVerified,retryAllowed,state')||v.state!=='available'||v.httpStatus!==200||
    v.diagnostic!=='IMAGE_AVAILABLE'||v.imageGetAttempted!==true||v.readinessVerified!==true||v.publicationEnabled!==false||v.retryAllowed!==false)throw Error('verified readiness required');
  return Object.freeze({accountId:c.e.accountId,image:c.binding.image,uploadHash:c.binding.hash,uploadedAt:c.binding.uploadedAt,
    evidenceDigest:digest([prior,a,b,d]),historicalAvailableAt:d.at});
}
// Only fixed categories leave this function. Never return arbitrary messages,
// service error codes, response body, identifiers or download URLs.
export function classifyReadinessError(status:number,body:unknown){
  const v=body&&typeof body==='object'&&!Array.isArray(body)?body as Record<string,unknown>:null;
  const code=typeof v?.code==='string'?v.code:'';
  const message=typeof v?.message==='string'?v.message.slice(0,4096):'';
  if(status===401)return 'GET_AUTHENTICATION_DENIED';
  if(status===403)return 'GET_PERMISSION_DENIED';
  if(status===404)return 'GET_IMAGE_NOT_FOUND';
  if(status===429)return 'GET_RATE_LIMITED';
  if(status>=500)return 'GET_PROVIDER_ERROR';
  if(status===400){
    if(/^(?:VERSION_MISSING|MISSING_VERSION|INVALID_VERSION|NONEXISTENT_VERSION|VERSION_NOT_SUPPORTED)$/.test(code)||/linkedin-version|version header|missing version|unsupported version/i.test(message))return 'GET_VERSION_RELATED_ERROR';
    return 'GET_BAD_REQUEST';
  }
  return 'GET_NON_SUCCESS';
}
async function runReadiness(input:Input,confirm:Confirm,factory:Factory,now:()=>number,slot:Slot){
  const activeSchema=slot==='01'?schema:schema02,activeMode=slot==='01'?mode:mode02;
  if(!/^[a-f0-9]{40}$/.test(input.sourceCommit)||!/^[a-f0-9]{64}$/.test(input.runtimeSha256))throw Error('invalid pins');
  const initial=await context(input.root,now,slot);
  const prior=slot==='02'?await predecessor(initial):null;
  await absent(initial.dir);
  const expiresAt=now()+600000;
  const bindingDigest=digest([activeSchema,activeMode,initial.binding.hash,initial.binding.image,initial.e.accountId,input.sourceCommit,input.runtimeSha256,expiresAt,...(prior?[prior]:[])]);
  const review=Object.freeze({mode:activeMode,sourceCommit:input.sourceCommit,runtimeSha256:input.runtimeSha256,expiresAt,
    confirmation:'READINESS-'+slot+' GET '+bindingDigest});
  if(await confirm(review)!==review.confirmation||now()>=expiresAt)throw Error('confirmation denied');
  const c=await context(input.root,now,slot);
  if(slot==='02'&&await predecessor(c)!==prior)throw Error('predecessor changed');
  if(c.binding.hash!==initial.binding.hash||c.binding.image!==initial.binding.image||c.e.accountId!==initial.e.accountId||
    c.e.credentials.accessToken!==initial.e.credentials.accessToken||c.e.credentials.clientSecret!==initial.e.credentials.clientSecret||now()>=expiresAt)throw Error('binding changed');
  await mkdir(c.dir,{mode:0o700});await sync(c.parent);
  await persist(c.dir,'01-claim.json',{schema:activeSchema,mode:activeMode,bindingDigest,expiresAt,at:now()});
  let state:Receipt['state']='unknown',httpStatus:number|null=null,imageGetAttempted=false,diagnostic='IDENTITY_DENIED';
  try{
    const send=factory(c.binding.image);
    let count=0;
    const verified=await reverifyOwnerEnrollment(c.vault,async(url,init)=>{
      const expected=count===0?['https://www.linkedin.com/oauth/v2/introspectToken','POST']:count===1?['https://api.linkedin.com/v2/userinfo','GET']:null;
      if(!expected||url!==expected[0]||init?.method!==expected[1]||init.redirect!=='error'||init.cache!=='no-store')throw Error('identity sequence denied');
      count++;return send(url,init);
    },now);
    if(count!==2||verified.accountId!==c.e.accountId||verified.subject!==c.e.subject||verified.credentials.accessToken!==c.e.credentials.accessToken||
      verified.credentials.clientSecret!==c.e.credentials.clientSecret||verified.expiresAt!==c.e.expiresAt||now()>=expiresAt)throw Error('identity changed');
    diagnostic='GET_UNCONFIRMED';
    await persist(c.dir,'02-get-started.json',{schema:activeSchema,bindingDigest,at:now()});
    if(now()>=expiresAt)throw Error('expired');
    imageGetAttempted=true;
    const url='https://api.linkedin.com/rest/images/'+encodeURIComponent(c.binding.image);
    const r=await send(url,{method:'GET',headers:{accept:'application/json',authorization:'Bearer '+verified.credentials.accessToken,'x-restli-protocol-version':'2.0.0',...(slot==='02'?{'linkedin-version':'202610'}:{})},
      redirect:'error',cache:'no-store',signal:AbortSignal.timeout(10000)});
    httpStatus=r.status;
    if(r.redirected||r.status!==200){
      state=!r.redirected&&[401,403].includes(r.status)?'denied':'unknown';
      if(slot==='02'){
        let errorBody:unknown=null;
        if(!r.redirected){try{errorBody=await json(r);}catch{/* classify status only */}}
        else await r.body?.cancel().catch(()=>{});
        diagnostic=r.redirected?'GET_NON_SUCCESS':classifyReadinessError(r.status,errorBody);
      }else{
        await r.body?.cancel().catch(()=>{});
        diagnostic=state==='denied'?'GET_PERMISSION_DENIED':'GET_NON_SUCCESS';
      }
    }else{
      const body=await json(r);
      state=classifyRestImageAvailability({image:c.binding.image,owner:'urn:li:person:'+verified.subject,status:r.status,redirected:r.redirected,body});
      diagnostic=state==='available'?'IMAGE_AVAILABLE':state==='pending'?'IMAGE_PROCESSING':state==='failed'?'IMAGE_PROCESSING_FAILED':'IMAGE_BINDING_OR_STATUS_UNVERIFIED';
    }
  }catch{/* No raw errors, retry, fallback or provider payload. */}
  const receipt:Receipt=Object.freeze({state,httpStatus,readinessVerified:state==='available',publicationEnabled:false,retryAllowed:false,imageGetAttempted,diagnostic});
  await persist(c.dir,'03-outcome.json',{schema:activeSchema,bindingDigest,at:now(),receipt});
  return receipt;
}
export function runOwnerImageReadiness(input:Input,confirm:Confirm){
  return runImageReadinessCandidate(input,confirm,createImageReadinessHttpsTransport);
}

export function runOwnerVersionedImageReadiness(input:Input,confirm:Confirm){
  return runVersionedImageReadinessCandidate(input,confirm,createVersionedImageReadinessHttpsTransport);
}
