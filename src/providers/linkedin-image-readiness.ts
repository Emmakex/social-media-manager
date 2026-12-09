// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Owner-only read-only candidate; never create an asset, download media or post.
import { createHash } from 'node:crypto';
import { constants as C } from 'node:fs';
import { lstat,realpath,mkdir,open } from 'node:fs/promises';
import { join,isAbsolute,resolve } from 'node:path';
import { readOwnerEnrollment,reverifyOwnerEnrollment } from './linkedin-enrollment-reader.ts';
import { readIssuedUploadBinding } from '../storage/image-asset-pilot-journal.ts';
import { ASSET_PILOT_FIXTURE_SHA256 } from './linkedin-image-asset-pilot.ts';
import { classifyRestImageAvailability } from './linkedin-rest-image-contract.ts';
import { createImageReadinessHttpsTransport } from './linkedin-image-asset-https.ts';

const schema='image-readiness-01-v1';
const mode='legacy-headerless-candidate';
type Receipt=Readonly<{state:'available'|'pending'|'failed'|'unknown'|'denied';httpStatus:number|null;
  readinessVerified:boolean;publicationEnabled:false;retryAllowed:false;imageGetAttempted:boolean;diagnostic:string}>;
const digest=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
async function context(root:string,now:()=>number){
  if(!isAbsolute(root)||resolve(root)!==root||await realpath(root)!==root)throw Error('invalid root');
  const st=await lstat(root);
  if(!st.isDirectory()||st.uid!==process.getuid?.()||(st.mode&0o022)!==0)throw Error('unsafe root');
  const vault=join(root,'.smm-linkedin-personal'),parent=join(root,'.smm-linkedin-image-pilot');
  const e=await readOwnerEnrollment(vault,now);
  const binding=await readIssuedUploadBinding(parent,e.accountId,ASSET_PILOT_FIXTURE_SHA256);
  if(binding.uploadedAt>now())throw Error('invalid upload time');
  return {vault,parent,e,binding,dir:join(parent,'image-readiness-01')};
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
type Review=Readonly<{mode:typeof mode;sourceCommit:string;runtimeSha256:string;expiresAt:number;confirmation:string}>;
type Confirm=(review:Review)=>Promise<string>;
type Factory=(image:string)=>typeof fetch;
// Explicit factory for closed synthetic tests. Owner CLI uses the fixed factory.
export async function runImageReadinessCandidate(input:Input,confirm:Confirm,factory:Factory,now=Date.now){
  if(!/^[a-f0-9]{40}$/.test(input.sourceCommit)||!/^[a-f0-9]{64}$/.test(input.runtimeSha256))throw Error('invalid pins');
  const initial=await context(input.root,now);
  await absent(initial.dir);
  const expiresAt=now()+600000;
  const bindingDigest=digest([schema,mode,initial.binding.hash,initial.binding.image,initial.e.accountId,input.sourceCommit,input.runtimeSha256,expiresAt]);
  const review=Object.freeze({mode,sourceCommit:input.sourceCommit,runtimeSha256:input.runtimeSha256,expiresAt,
    confirmation:'READINESS-01 GET '+bindingDigest});
  if(await confirm(review)!==review.confirmation||now()>=expiresAt)throw Error('confirmation denied');
  const c=await context(input.root,now);
  if(c.binding.hash!==initial.binding.hash||c.binding.image!==initial.binding.image||c.e.accountId!==initial.e.accountId||
    c.e.credentials.accessToken!==initial.e.credentials.accessToken||c.e.credentials.clientSecret!==initial.e.credentials.clientSecret||now()>=expiresAt)throw Error('binding changed');
  await mkdir(c.dir,{mode:0o700});await sync(c.parent);
  await persist(c.dir,'01-claim.json',{schema,mode,bindingDigest,expiresAt,at:now()});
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
    await persist(c.dir,'02-get-started.json',{schema,bindingDigest,at:now()});
    if(now()>=expiresAt)throw Error('expired');
    imageGetAttempted=true;
    const url='https://api.linkedin.com/rest/images/'+encodeURIComponent(c.binding.image);
    const r=await send(url,{method:'GET',headers:{accept:'application/json',authorization:'Bearer '+verified.credentials.accessToken,'x-restli-protocol-version':'2.0.0'},
      redirect:'error',cache:'no-store',signal:AbortSignal.timeout(10000)});
    httpStatus=r.status;
    if(r.redirected||r.status!==200){
      await r.body?.cancel().catch(()=>{});
      state=!r.redirected&&[401,403].includes(r.status)?'denied':'unknown';
      diagnostic=state==='denied'?'GET_PERMISSION_DENIED':'GET_NON_SUCCESS';
    }else{
      const body=await json(r);
      state=classifyRestImageAvailability({image:c.binding.image,owner:'urn:li:person:'+verified.subject,status:r.status,redirected:r.redirected,body});
      diagnostic=state==='available'?'IMAGE_AVAILABLE':state==='pending'?'IMAGE_PROCESSING':state==='failed'?'IMAGE_PROCESSING_FAILED':'IMAGE_BINDING_OR_STATUS_UNVERIFIED';
    }
  }catch{/* No raw errors, retry, fallback or provider payload. */}
  const receipt:Receipt=Object.freeze({state,httpStatus,readinessVerified:state==='available',publicationEnabled:false,retryAllowed:false,imageGetAttempted,diagnostic});
  await persist(c.dir,'03-outcome.json',{schema,bindingDigest,at:now(),receipt});
  return receipt;
}
export function runOwnerImageReadiness(input:Input,confirm:Confirm){
  return runImageReadinessCandidate(input,confirm,createImageReadinessHttpsTransport);
}
