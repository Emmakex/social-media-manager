// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Owner-only one-shot runtime. Not wired to MCP, HTTP gateway or production.
import { constants as C } from 'node:fs';
import { lstat,realpath,mkdir,open } from 'node:fs/promises';
import { join,isAbsolute,resolve } from 'node:path';
import { readOwnerEnrollment,reverifyOwnerEnrollment } from './linkedin-enrollment-reader.ts';
import { inspectVerifiedIssuedReadiness } from './linkedin-image-readiness.ts';
import { createIssuedImagePostReview,prepareIssuedImagePostPayload,issuedImagePostDraft } from './linkedin-issued-image-post-candidate.ts';
import { createIssuedPostHttpsTransport } from './linkedin-image-asset-https.ts';
import { classifyRestImagePostObservation } from './linkedin-rest-image-contract.ts';

const schema='issued-image-post-01-v1';
type Input=Readonly<{root:string;sourceCommit:string;runtimeSha256:string}>;
type Review=Readonly<{sourceCommit:string;runtimeSha256:string;expiresAt:number;confirmation:string;commentary:string;altText:string;visibility:'PUBLIC';imageSha256:string;version:'202610'}>;
type Confirm=(review:Review)=>Promise<string>;
type Factory=typeof createIssuedPostHttpsTransport;
type State='not-posted'|'accepted'|'failed'|'unknown';
async function context(root:string,now:()=>number){
  if(!isAbsolute(root)||resolve(root)!==root||await realpath(root)!==root)throw Error('invalid root');
  const s=await lstat(root);
  if(!s.isDirectory()||s.uid!==process.getuid?.()||(s.mode&0o022)!==0)throw Error('unsafe root');
  const parent=join(root,'.smm-linkedin-image-pilot'),vault=join(root,'.smm-linkedin-personal');
  const evidence=await inspectVerifiedIssuedReadiness(root,now),e=await readOwnerEnrollment(vault,now);
  if(e.accountId!==evidence.accountId)throw Error('account mismatch');
  return {parent,vault,evidence,e,dir:join(parent,'image-post-01')};
}
async function absent(dir:string){
  try{await lstat(dir);}catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')return;throw e;}throw Error('post claim already exists');
}
async function sync(dir:string){
  const f=await open(dir,C.O_RDONLY|C.O_DIRECTORY|C.O_NOFOLLOW);try{await f.sync();}finally{await f.close();}
}
async function persist(dir:string,name:string,value:unknown){
  const st=await lstat(dir);
  if(!st.isDirectory()||st.uid!==process.getuid?.()||(st.mode&0o7777)!==0o700||await realpath(dir)!==dir)throw Error('unsafe post journal');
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
export async function runIssuedImagePostCandidate(input:Input,confirm:Confirm,factory:Factory,now=Date.now){
  const initial=await context(input.root,now);
  await absent(initial.dir);
  const review=createIssuedImagePostReview(initial.evidence,{sourceCommit:input.sourceCommit,runtimeSha256:input.runtimeSha256},now()+600000,now());
  const approval=Object.freeze({...issuedImagePostDraft,sourceCommit:input.sourceCommit,runtimeSha256:input.runtimeSha256,
    expiresAt:review.expiresAt,confirmation:'IMAGE-POST-01 PUBLISH '+review.hash});
  if(await confirm(approval)!==approval.confirmation||now()>=review.expiresAt)throw Error('confirmation denied');
  const c=await context(input.root,now);
  const current=createIssuedImagePostReview(c.evidence,review.pins,review.expiresAt,now());
  if(current.hash!==review.hash||c.e.accountId!==initial.e.accountId||c.e.credentials.accessToken!==initial.e.credentials.accessToken||
    c.e.credentials.clientSecret!==initial.e.credentials.clientSecret||c.e.expiresAt!==initial.e.expiresAt)throw Error('binding changed');
  await mkdir(c.dir,{mode:0o700});await sync(c.parent);
  await persist(c.dir,'01-claim.json',{schema,reviewHash:review.hash,sourceCommit:input.sourceCommit,runtimeSha256:input.runtimeSha256,expiresAt:review.expiresAt,at:now()});
  let state:State='not-posted',httpStatus:number|null=null,postAttempted=false,readinessVerified=false,providerId:string|undefined,diagnostic='IDENTITY_DENIED';
  try{
    const send=factory({image:c.evidence.image,subject:c.e.subject,commentary:issuedImagePostDraft.commentary,altText:issuedImagePostDraft.altText,expiresAt:review.expiresAt});
    let count=0;
    const verified=await reverifyOwnerEnrollment(c.vault,async(url,init)=>{
      const expected=count===0?['https://www.linkedin.com/oauth/v2/introspectToken','POST']:count===1?['https://api.linkedin.com/v2/userinfo','GET']:null;
      if(!expected||url!==expected[0]||init?.method!==expected[1]||init.redirect!=='error'||init.cache!=='no-store')throw Error('identity sequence denied');
      count++;return send(url,init);
    },now);
    if(count!==2||verified.accountId!==c.e.accountId||verified.subject!==c.e.subject||verified.credentials.accessToken!==c.e.credentials.accessToken||
      verified.credentials.clientSecret!==c.e.credentials.clientSecret||verified.expiresAt!==c.e.expiresAt||now()>=review.expiresAt)throw Error('identity changed');
    diagnostic='FRESH_READINESS_DENIED';
    await persist(c.dir,'02-readiness-started.json',{schema,reviewHash:review.hash,at:now()});
    const headers={accept:'application/json',authorization:'Bearer '+verified.credentials.accessToken,'linkedin-version':'202610','x-restli-protocol-version':'2.0.0'};
    const ready=await send('https://api.linkedin.com/rest/images/'+encodeURIComponent(c.evidence.image),{method:'GET',headers,redirect:'error',cache:'no-store',signal:AbortSignal.timeout(10000)});
    if(ready.status!==200||ready.redirected){await ready.body?.cancel().catch(()=>{});throw Error('fresh readiness denied');}
    const body=await json(ready),observedAt=now();
    const payloadInput={review,approvedHash:review.hash,identity:{subject:verified.subject,clientId:verified.credentials.clientId},
      readiness:{status:ready.status,redirected:ready.redirected,body,observedAt}};
    const payload=prepareIssuedImagePostPayload(payloadInput,now());
    readinessVerified=true;
    await persist(c.dir,'03-post-started.json',{schema,reviewHash:review.hash,observedAt,at:now()});
    // Revalidate after durable write, never send on stale readiness or expiry.
    if(prepareIssuedImagePostPayload(payloadInput,now()).body!==payload.body||verified.expiresAt<=Math.floor(now()/1000)+60)throw Error('post gate denied');
    diagnostic='POST_UNCONFIRMED';state='unknown';postAttempted=true;
    const response=await send(payload.url,{method:payload.method,headers:{...payload.headers,...headers},body:payload.body,redirect:'error',cache:'no-store',signal:AbortSignal.timeout(10000)});
    httpStatus=response.status;
    const outcome=classifyRestImagePostObservation(response.status,response.redirected,response.headers.get('x-restli-id'));
    await response.body?.cancel().catch(()=>{});
    state=outcome.state;providerId=outcome.providerId;
    diagnostic=state==='accepted'?'POST_ACCEPTED_UNVERIFIED':state==='failed'?'POST_REJECTED':'POST_UNCONFIRMED';
  }catch{/* Fixed diagnostics only. A consumed attempt never reopens. */}
  const receipt=Object.freeze({state,httpStatus,readinessVerified,postAttempted,providerIdKnown:providerId!==undefined,verified:false as const,
    reconciliationRequired:state==='accepted'||state==='unknown',publicationEnabled:false as const,retryAllowed:false as const,diagnostic});
  // A known post URN is kept only in the private durable journal, not stdout.
  await persist(c.dir,'04-outcome.json',{schema,reviewHash:review.hash,at:now(),receipt,...(providerId?{providerId}:{})});
  return receipt;
}
export function runOwnerIssuedImagePost(input:Input,confirm:Confirm){
  return runIssuedImagePostCandidate(input,confirm,createIssuedPostHttpsTransport);
}
