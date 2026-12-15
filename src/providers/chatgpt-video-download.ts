// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Isolated HTTPS transport candidate. No MCP registration or live authority.
// Do not invoke with real attachments until separate video policy/quota gates exist.
import { Resolver } from 'node:dns/promises';
import { request, type RequestOptions } from 'node:https';
import type { IncomingMessage } from 'node:http';
import { checkServerIdentity } from 'node:tls';
import { rm } from 'node:fs/promises';
import { publicIpv4,reviewedDownloadTarget } from './chatgpt-image-download.ts';
import { ROUTINE_MEDIA_HOST,ROUTINE_MEDIA_UK_HOST } from '../runtime/routine-media-policy.ts';
import { stageVideoReplyCandidate,VIDEO_STAGE_MAX_BYTES } from './chatgpt-video-stage.ts';
import { createHash } from 'node:crypto';
import type { SignedVideoReceiveGrant } from '../runtime/video-receive-delegation.ts';
import { sendInstalledDelegatedVideoIntakeCandidate,sendInstalledVideoIntakeCandidate } from '../runtime/video-intake-socket.ts';

export const VIDEO_TOTAL_MS=120_000;
export const VIDEO_IDLE_MS=10_000;
function denied():never{throw Error('video retrieval rejected or unavailable');}

// An exact host must be independently selected by the future video authority.
// Compiled names are a ceiling, not a grant. No wildcard or discovered host.
export function videoTargetCandidate(raw:string,host:string,declaredMime:string){
  if((host!==ROUTINE_MEDIA_HOST&&host!==ROUTINE_MEDIA_UK_HOST)||declaredMime!=='video/mp4')denied();
  const u=reviewedDownloadTarget(raw,[host]);
  if(!u.search||u.pathname==='/')denied();
  return u;
}
export function selectVideoAddressCandidate(addresses:readonly string[]){
  if(!addresses.length||addresses.length>32||addresses.some(a=>!publicIpv4(a)))denied();
  return addresses[0];
}
export function videoRequestCandidate(raw:string,host:string,declaredMime:string,addresses:readonly string[],signal:AbortSignal):RequestOptions{
  const u=videoTargetCandidate(raw,host,declaredMime);
  return {hostname:selectVideoAddressCandidate(addresses),port:443,servername:u.hostname,
    checkServerIdentity:(_host,cert)=>checkServerIdentity(u.hostname,cert),rejectUnauthorized:true,
    method:'GET',path:u.pathname+u.search,agent:false,signal,maxHeaderSize:16384,
    headers:{host:u.hostname,accept:'video/mp4','accept-encoding':'identity'}};
}
export function checkVideoRawHeadersCandidate(raw:readonly string[]){
  if(raw.length%2!==0)denied();
  const unique=new Set(['content-type','content-length','content-range','content-encoding','transfer-encoding']);
  const seen=new Set<string>();
  for(let i=0;i<raw.length;i+=2){
    const name=raw[i].toLowerCase();
    if(unique.has(name)){if(seen.has(name))denied();seen.add(name);}
  }
  // Require exact declared length; chunked transfer is deliberately not admitted.
  if(!seen.has('content-type')||!seen.has('content-length')||seen.has('transfer-encoding'))denied();
}

// Trusted internal response consumer. No URL or response details returned to
// MCP. Cancellation bounds network I/O; callbacks must cooperate.
async function withVideoResponseCandidate<T>(raw:string,host:string,declaredMime:string,
  consume:(response:IncomingMessage,signal:AbortSignal)=>Promise<T>,outer?:AbortSignal){
  const resolver=new Resolver({timeout:2000,tries:1});
  const controller=new AbortController();
  const abort=()=>{controller.abort();resolver.cancel();};
  let response:IncomingMessage|undefined;
  let phase='dns',reason='unspecified';
  const started=performance.now();
  const timer=setTimeout(()=>{reason='total-deadline';abort();},VIDEO_TOTAL_MS);
  const outerAbort=()=>{reason='outer-abort';abort();};
  outer?.addEventListener('abort',outerAbort,{once:true});
  try{
    if(outer?.aborted)outerAbort();
    if(controller.signal.aborted)denied();
    const u=videoTargetCandidate(raw,host,declaredMime);
    const addresses=await resolver.resolve4(u.hostname);
    if(controller.signal.aborted)denied();
    const opts=videoRequestCandidate(raw,host,declaredMime,addresses,controller.signal);
    phase='https-headers';
    response=await new Promise<IncomingMessage>((resolve,reject)=>{
      const req=request(opts,res=>{
        res.on('error',()=>{});
        try{
          checkVideoRawHeadersCandidate(res.rawHeaders);
          if(res.statusCode!==200)denied();
          resolve(res);
        }catch{res.destroy();reject(Error('video response rejected'));}
      });
      req.on('error',()=>reject(Error('video request unavailable')));
      req.setTimeout(VIDEO_IDLE_MS,()=>{reason='https-idle';req.destroy(Error('video idle deadline'));});
      req.end();
    });
    phase='stream-forward';
    const result=await consume(response,controller.signal);
    if(controller.signal.aborted||!response.complete)denied();
    return result;
  }catch{
    // Fixed labels and counters only. Never log exception messages, URLs,
    // request headers, tokens, file names or provider response bodies.
    console.error('VIDEO_HTTPS_FAILURE phase='+phase+' reason='+reason+
      ' complete='+String(response?.complete===true)+' elapsedMs='+Math.round(performance.now()-started));
    denied();
  }
  finally{
    response?.destroy();
    clearTimeout(timer);
    outer?.removeEventListener('abort',outerAbort);
    resolver.cancel();
  }
}
// Legacy offline staging candidate, retained for regression compatibility.
export async function retrieveVideoCandidate(root:string,raw:string,host:string,declaredMime:string,outer?:AbortSignal){
  let staged:Awaited<ReturnType<typeof stageVideoReplyCandidate>>|undefined;
  try{
    return await withVideoResponseCandidate(raw,host,declaredMime,async(response,signal)=>{
      staged=await stageVideoReplyCandidate(root,{status:response.statusCode??0,headers:response.headers,body:response},signal);
      return staged;
    },outer);
  }catch{
    if(staged)await rm(staged.directory,{recursive:true,force:true});
    denied();
  }
}
type Approved=Readonly<{sha256:string;byteLength:number}>;
type Reply=Readonly<{status:number;headers:Record<string,string|string[]|undefined>;body:AsyncIterable<Uint8Array>;complete:()=>boolean}>;
type Sender=typeof sendInstalledVideoIntakeCandidate;
export function checkVideoForwardHeadersCandidate(r:Pick<Reply,'status'|'headers'>,approved:Approved){
  const h=r.headers;
  if(!/^[a-f0-9]{64}$/.test(approved.sha256)||!Number.isSafeInteger(approved.byteLength)||
     approved.byteLength<16||approved.byteLength>VIDEO_STAGE_MAX_BYTES||r.status!==200||
     h['content-type']!=='video/mp4'||h['content-length']!==String(approved.byteLength)||
     h['content-range']!==undefined||h['transfer-encoding']!==undefined||
     (h['content-encoding']!==undefined&&h['content-encoding']!=='identity'))denied();
}
// Direct streaming, no gateway file creation. The broker independently
// hashes the same bytes and only queues after exact EOF. A digest mismatch
// throws before the sender half-closes the socket, never a successful EOF.
export async function forwardVideoReplyCandidate(r:Reply,approved:Approved,
  authorize:()=>Promise<void>,send:Sender,signal?:AbortSignal){
  const expected=Object.freeze({sha256:approved.sha256,byteLength:approved.byteLength});
  checkVideoForwardHeadersCandidate(r,expected);
  const check=async()=>{if(signal?.aborted)denied();await authorize();if(signal?.aborted)denied();};
  await check();
  let finished=false;
  async function* body(){
    const hash=createHash('sha256');let n=0;
    for await(const chunk of r.body){
      await check();
      if(!(chunk instanceof Uint8Array)||chunk.byteLength>expected.byteLength-n)denied();
      for(let off=0;off<chunk.byteLength;off+=64*1024){
        if(signal?.aborted)denied();
        const b=Buffer.from(chunk.subarray(off,off+64*1024));
        hash.update(b);n+=b.length;yield b;
      }
    }
    await check();
    if(n!==expected.byteLength||hash.digest('hex')!==expected.sha256||!r.complete())denied();
    finished=true;
  }
  const receipt=await send(expected,body(),signal);
  if(!finished||receipt.version!==1||receipt.state!=='queued'||receipt.decoderVerified!==false||receipt.publicationEnabled!==false)denied();
  await check();
  return Object.freeze({version:1,state:'queued',decoderVerified:false,publicationEnabled:false});
}
// Candidate only: caller must obtain and recheck independent owner and OAuth
// authority, plus the exact host grant. No MCP registration in this module.
export async function forwardInstalledVideoCandidate(raw:string,host:string,declaredMime:string,
  approved:Approved,authorize:()=>Promise<void>,outer?:AbortSignal){
  try{
    if(outer?.aborted)denied();
    await authorize();
    return await withVideoResponseCandidate(raw,host,declaredMime,(response,signal)=>
      forwardVideoReplyCandidate({status:response.statusCode??0,headers:response.headers,body:response,complete:()=>response.complete},
        approved,authorize,sendInstalledVideoIntakeCandidate,signal),outer);
  }catch{denied();}
}

export async function forwardInstalledDelegatedVideoCandidate(raw:string,host:string,grant:SignedVideoReceiveGrant,
  authorize:()=>Promise<void>,outer?:AbortSignal){
  if(outer?.aborted)denied();await authorize();
  return withVideoResponseCandidate(raw,host,'video/mp4',(response,signal)=>
    forwardVideoReplyCandidate({status:response.statusCode??0,headers:response.headers,body:response,complete:()=>response.complete},
      grant.approval,authorize,async(d,body,s)=>{
        if(d.sha256!==grant.approval.sha256||d.byteLength!==grant.approval.byteLength)denied();
        return sendInstalledDelegatedVideoIntakeCandidate(grant,body,s);
      },signal),outer);
}

export async function identifyVideoReplyCandidate(r:Reply,authorize:()=>Promise<void>,signal?:AbortSignal){
  const length=r.headers['content-length'];
  if(typeof length!=='string'||!/^[1-9]\d{0,8}$/.test(length))denied();
  const byteLength=Number(length);
  checkVideoForwardHeadersCandidate(r,{sha256:'0'.repeat(64),byteLength});
  const check=async()=>{if(signal?.aborted)denied();await authorize();if(signal?.aborted)denied();};
  await check();
  const digest=createHash('sha256'),prefix=Buffer.alloc(12);let count=0;
  for await(const chunk of r.body){
    await check();
    if(!(chunk instanceof Uint8Array)||chunk.byteLength>byteLength-count)denied();
    if(count<12)Buffer.from(chunk.subarray(0,12-count)).copy(prefix,count);
    digest.update(chunk);count+=chunk.byteLength;
  }
  await check();
  if(count!==byteLength||!r.complete()||prefix.toString('ascii',4,8)!=='ftyp'||
    prefix.readUInt32BE(0)<16||prefix.readUInt32BE(0)>byteLength)denied();
  return Object.freeze({sha256:digest.digest('hex'),byteLength});
}
export async function identifyInstalledVideoCandidate(raw:string,host:string,authorize:()=>Promise<void>,outer:AbortSignal){
  if(outer.aborted)denied();await authorize();
  return withVideoResponseCandidate(raw,host,'video/mp4',(response,signal)=>
    identifyVideoReplyCandidate({status:response.statusCode??0,headers:response.headers,body:response,complete:()=>response.complete},authorize,signal),outer);
}
