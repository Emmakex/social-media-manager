// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Unmounted upload-only HTTPS transport. No Posts endpoint, redirect, retry,
// proxy, refresh, arbitrary destinations or credential forwarding to upload URLs.
import { request as httpsRequest } from 'node:https';
import { prepareVideoInitializeCandidate,parseVideoInitialization,prepareVideoFinalizeCandidate,
  classifyVideoAvailability,VIDEO_VERSION,type PartObservation } from './linkedin-rest-video-contract.ts';
type Input=Readonly<{url:string;method:'POST'|'PUT'|'GET';headers:Readonly<Record<string,string>>;body:string|Buffer|null}>;
type Wire=Readonly<{url:string;method:Input['method'];headers:Readonly<Record<string,string>>;body:Buffer;signal:AbortSignal}>;
type Raw=Readonly<{status:number;body:Buffer;contentType:string|null;etag:string|null;postId?:string|null}>;
type Exchange=(r:Wire)=>Promise<Raw>;
const MAX_RESPONSE=1024*1024;
function deny():never{throw Error('video HTTPS transport stopped');}
function json(r:Raw):unknown{
  if(!/^application\/json(?:\s*;|$)/i.test(r.contentType??''))deny();
  return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(r.body));
}
const tokenPattern=/^[A-Za-z0-9._~+\/-]+=*$/;
function sameHeaders(a:Readonly<Record<string,string>>,b:Readonly<Record<string,string>>){
  return Object.keys(a).length===Object.keys(b).length&&Object.entries(b).every(([k,v])=>a[k]===v);
}
type Target=Readonly<{owner:string;byteLength:number;expiresAt:number}>;
export function createVideoUploadHttpsPolicy(target:Target,token:string,exchange:Exchange,now=Date.now,outer?:AbortSignal){
  const plan=Object.freeze({...target});
  if(!tokenPattern.test(token)||token.length>8192||!Number.isSafeInteger(plan.expiresAt)||plan.expiresAt<=now()||plan.expiresAt-now()>900000)deny();
  const initialize=prepareVideoInitializeCandidate(plan.owner,plan.byteLength,'large-offline');
  let phase:'initialize'|'part'|'finalize'|'availability'|'closed'='initialize';
  let active=false;
  let init:ReturnType<typeof parseVideoInitialization>|undefined;
  let snapshot:unknown;
  const observed:PartObservation[]=[];
  return async(r:Input)=>{
    if(active||phase==='closed')deny();active=true;
    try{
      if(outer?.aborted||now()>=plan.expiresAt)deny();
      const step=phase;
      let headers:Record<string,string>,body:Buffer;
      if(step==='initialize'||step==='finalize'){
        const expected=step==='initialize'?initialize:prepareVideoFinalizeCandidate(snapshot,plan.byteLength,observed,now(),'large-offline');
        if(r.url!==expected.url||r.method!==expected.method||r.body!==expected.body||!sameHeaders(r.headers,expected.headers))deny();
        body=Buffer.from(expected.body);
        headers={...expected.headers,accept:'application/json',authorization:'Bearer '+token};
      }else if(step==='part'){
        const p=init?.parts[observed.length];
        if(!p||now()>=(init?.expiresAt??0)||r.url!==p.uploadUrl||r.method!=='PUT'||
          !sameHeaders(r.headers,{'content-type':'application/octet-stream'})||!Buffer.isBuffer(r.body)||r.body.length!==p.lastByte-p.firstByte+1)deny();
        // The signed provider capability is the only credential for this host.
        // Never attach member bearer token or API headers to the PUT.
        headers={'content-type':'application/octet-stream'};body=Buffer.from(r.body);
      }else{
        const expected={'linkedin-version':VIDEO_VERSION,'x-restli-protocol-version':'2.0.0',accept:'application/json'};
        if(!init||r.url!=='https://api.linkedin.com/rest/videos/'+encodeURIComponent(init.video)||r.method!=='GET'||r.body!==null||!sameHeaders(r.headers,expected))deny();
        headers={...expected,authorization:'Bearer '+token};body=Buffer.alloc(0);
      }
      const timeLeft=Math.min(plan.expiresAt,step==='part'||step==='finalize'?init?.expiresAt??0:plan.expiresAt)-now();
      if(timeLeft<=0)deny();
      const deadline=AbortSignal.timeout(Math.max(1,Math.min(timeLeft,step==='part'?30000:15000)));
      const signal=outer?AbortSignal.any([outer,deadline]):deadline;
      const response=await exchange(Object.freeze({url:r.url,method:r.method,headers:Object.freeze(headers),body,signal}));
      if(!Number.isInteger(response.status)||response.status<200||response.status>599||
        (response.status>=300&&response.status<400)||response.body.length>MAX_RESPONSE)deny();
      if(step==='initialize'){
        if(response.status!==200)deny();
        init=parseVideoInitialization(json(response),plan.byteLength,now(),'large-offline');
        snapshot=Object.freeze({value:Object.freeze({video:init.video,uploadUrlsExpireAt:init.expiresAt,uploadToken:init.uploadToken,uploadInstructions:init.parts})});
        phase='part';
        return {status:200,redirected:false as const,body:snapshot};
      }
      if(step==='part'){
        if(!init||![200,201].includes(response.status)||typeof response.etag!=='string')deny();
        const raw=response.etag,tag=raw.startsWith('"')&&raw.endsWith('"')?raw.slice(1,-1):raw;
        if(!/^[A-Za-z0-9_./~+=-]{1,4096}$/.test(tag)||observed.some(x=>x.etag===tag))deny();
        observed.push({index:observed.length,status:response.status,redirected:false,etag:tag});
        phase=observed.length===init.parts.length?'finalize':'part';
        return {status:response.status,redirected:false as const,body:null,etag:tag};
      }
      if(step==='finalize'){
        if(![200,204].includes(response.status))deny();
        phase='availability';
        return {status:response.status,redirected:false as const,body:null};
      }
      phase='closed';
      if(response.status!==200)deny();
      return {status:200,redirected:false as const,body:json(response)};
    }catch{phase='closed';deny();}finally{active=false;}
  };
}
async function directExchange(r:Wire):Promise<Raw>{
  return new Promise((resolve,reject)=>{
    const req=httpsRequest(new URL(r.url),{method:r.method,agent:false,rejectUnauthorized:true,minVersion:'TLSv1.2',
      signal:r.signal,headers:{...r.headers,connection:'close','accept-encoding':'identity',
        ...(r.method==='GET'?{}:{'content-length':String(r.body.length)})}},res=>{
      const fail=()=>{res.destroy();req.destroy();reject(Error('video HTTPS response rejected'));};
      const unique=(name:string)=>{
        const values:string[]=[];
        for(let i=0;i<res.rawHeaders.length;i+=2)if(res.rawHeaders[i].toLowerCase()===name)values.push(res.rawHeaders[i+1]);
        if(values.length>1)throw Error('duplicate response header');
        return values[0]??null;
      };
      let length:string|null,contentType:string|null,etag:string|null,postId:string|null;
      try{
        length=unique('content-length');contentType=unique('content-type');etag=unique('etag');postId=unique('x-restli-id');
        const encoding=unique('content-encoding');
        if((length!==null&&(!/^\d+$/.test(length)||Number(length)>MAX_RESPONSE))||(encoding!==null&&encoding!=='identity'))throw Error();
      }catch{fail();return;}
      let total=0;const chunks:Buffer[]=[];
      res.on('data',(b:Buffer)=>{total+=b.length;if(total>MAX_RESPONSE){fail();return;}chunks.push(b);});
      res.on('error',()=>reject(Error('video HTTPS response interrupted')));
      res.on('aborted',()=>reject(Error('video HTTPS response interrupted')));
      res.on('end',()=>{
        if(!res.complete||!res.statusCode||(length!==null&&Number(length)!==total)){fail();return;}
        resolve({status:res.statusCode,body:Buffer.concat(chunks,total),contentType,etag,postId});
      });
    });
    req.on('error',()=>reject(Error('video HTTPS request failed')));
    req.on('upgrade',(_r,s)=>{s.destroy();req.destroy();reject(Error('video HTTPS upgrade denied'));});
    req.setTimeout(10000,()=>req.destroy(Error('video HTTPS idle deadline')));
    req.end(r.method==='GET'?undefined:r.body);
  });
}
// Local owner runtime must establish verified identity, independent approval,
// durable attempt claim, source validation and restricted execution first.
export function createVideoUploadHttpsTransportCandidate(target:Target,token:string,signal:AbortSignal){
  return createVideoUploadHttpsPolicy(target,token,directExchange,Date.now,signal);
}

// Separate fixed two-request identity verification. No upload or Posts route.
// Accept only the exact existing enrollment credentials and official endpoints.
export function createVideoIdentityHttpsTransportCandidate(credentials:Readonly<{clientId:string;clientSecret:string;accessToken:string}>,outer:AbortSignal):typeof fetch{
  const c=Object.freeze({...credentials});
  if(!tokenPattern.test(c.accessToken)||c.accessToken.length>8192)deny();
  const body=new URLSearchParams({client_id:c.clientId,client_secret:c.clientSecret,token:c.accessToken}).toString();
  let step=0,busy=false,closed=false;
  return async(input,init)=>{
    if(closed||busy||outer.aborted)deny();busy=true;
    try{
      const first=step===0;
      if(step>1||typeof input!=='string'||input!==(first?'https://www.linkedin.com/oauth/v2/introspectToken':'https://api.linkedin.com/v2/userinfo')||
        init?.method!==(first?'POST':'GET')||init.redirect!=='error'||init.cache!=='no-store'||!init.signal||init.signal.aborted)deny();
      const expected:Record<string,string>=first?{'content-type':'application/x-www-form-urlencoded',accept:'application/json'}:
        {authorization:'Bearer '+c.accessToken,accept:'application/json'};
      if(!sameHeaders(Object.fromEntries(new Headers(init.headers).entries()),expected)||
        (first?init.body!==body:init.body!=null))deny();
      step++;
      const r=await directExchange({url:input,method:first?'POST':'GET',headers:expected,body:Buffer.from(first?body:''),
        signal:AbortSignal.any([outer,init.signal,AbortSignal.timeout(10000)])});
      if(r.status!==200||r.body.length>65536||!/^application\/json(?:\s*;|$)/i.test(r.contentType??''))deny();
      if(step===2)closed=true;
      return new Response(new Uint8Array(r.body),{status:200,headers:{'content-type':r.contentType??'application/json'}});
    }catch{closed=true;deny();}finally{busy=false;}
  };
}

// Dedicated read-only probe after completed upload. Never initialize or PUT.
export async function probeUploadedVideoAvailabilityCandidate(owner:string,video:string,token:string,outer:AbortSignal){
  if(!/^urn:li:person:[A-Za-z0-9_-]{1,128}$/.test(owner)||!/^urn:li:video:[A-Za-z0-9_-]{1,128}$/.test(video)||
    !tokenPattern.test(token)||token.length>8192||outer.aborted)deny();
  const r=await directExchange({url:'https://api.linkedin.com/rest/videos/'+encodeURIComponent(video),method:'GET',
    headers:{'linkedin-version':VIDEO_VERSION,'x-restli-protocol-version':'2.0.0',accept:'application/json',authorization:'Bearer '+token},
    body:Buffer.alloc(0),signal:AbortSignal.any([outer,AbortSignal.timeout(15000)])});
  if(r.status!==200)deny();
  return classifyVideoAvailability({owner,video,status:r.status,redirected:false,body:json(r)});
}

// Separate one-shot post transport; upload transport remains upload-only.
// Only the exact reviewed video payload is accepted by the controller.
// Encode human-reviewed commentary as LinkedIn little Text. Preserve deliberate
// standalone hashtags, but treat all other reserved punctuation as plain text.
// https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/little-text-format
export function encodeVideoPostCommentary(text:string){
  return text.replace(/(^|\s)(#[\p{L}\p{N}]+)(?=\s|$)|[|{}@\[\]()<>#\\*_~]/gu,
    (match,prefix:string|undefined,tag:string|undefined)=>tag!==undefined?(prefix??'')+tag:'\\'+match);
}
export function buildVideoPostPayload(owner:string,video:string,commentary:string,title:string){
  if(!/^urn:li:person:[A-Za-z0-9_-]{1,128}$/.test(owner)||!/^urn:li:video:[A-Za-z0-9_-]{1,128}$/.test(video)||
     typeof commentary!=='string'||!commentary.trim()||Array.from(commentary).length>3000||
     typeof title!=='string'||!title.trim()||Array.from(title).length>200||
     /[\x00-\x08\x0b-\x1f\x7f]/.test(commentary)||/[\p{Cc}\p{Cf}]/u.test(title))deny();
  return JSON.stringify({author:owner,commentary:encodeVideoPostCommentary(commentary),visibility:'PUBLIC',
    distribution:{feedDistribution:'MAIN_FEED',targetEntities:[],thirdPartyDistributionChannels:[]},
    content:{media:{title,id:video}},lifecycleState:'PUBLISHED',isReshareDisabledByAuthor:false});
}
export function classifyVideoPostReceipt(status:number,id:unknown){
  if(status===201&&typeof id==='string'&&/^urn:li:(share|ugcPost):[0-9]{1,30}$/.test(id))
    return Object.freeze({state:'accepted' as const,providerId:id});
  return Object.freeze({state:[400,401,403,404,422].includes(status)?'failed' as const:'unknown' as const,providerId:null});
}
export function createSingleVideoPostTransport(owner:string,video:string,commentary:string,title:string,token:string,signal:AbortSignal){
  const payload=buildVideoPostPayload(owner,video,commentary,title);
  if(!tokenPattern.test(token)||token.length>8192)deny();
  let used=false;
  return async()=>{
    if(used||signal.aborted)deny();used=true;
    const r=await directExchange({url:'https://api.linkedin.com/rest/posts',method:'POST',
      headers:{'content-type':'application/json','linkedin-version':VIDEO_VERSION,'x-restli-protocol-version':'2.0.0',authorization:'Bearer '+token},
      body:Buffer.from(payload),signal:AbortSignal.any([signal,AbortSignal.timeout(15000)])});
    return {...classifyVideoPostReceipt(r.status,r.postId),httpStatus:r.status};
  };
}
