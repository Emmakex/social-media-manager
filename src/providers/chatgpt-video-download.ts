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
import { stageVideoReplyCandidate } from './chatgpt-video-stage.ts';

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

// A network deadline destroys the request even if a response stalls. Disk cleanup
// and fsync remain cooperative; this is not an OS-level execution time guarantee.
export async function retrieveVideoCandidate(root:string,raw:string,host:string,declaredMime:string,outer?:AbortSignal){
  const resolver=new Resolver({timeout:2000,tries:1});
  const controller=new AbortController();
  const abort=()=>{controller.abort();resolver.cancel();};
  let staged:Awaited<ReturnType<typeof stageVideoReplyCandidate>>|undefined;
  let response:IncomingMessage|undefined;
  const timer=setTimeout(abort,VIDEO_TOTAL_MS);
  outer?.addEventListener('abort',abort,{once:true});
  try{
    if(outer?.aborted)abort();
    if(controller.signal.aborted)denied();
    const u=videoTargetCandidate(raw,host,declaredMime);
    const addresses=await resolver.resolve4(u.hostname);
    if(controller.signal.aborted)denied();
    const opts=videoRequestCandidate(raw,host,declaredMime,addresses,controller.signal);
    response=await new Promise<IncomingMessage>((resolve,reject)=>{
      const req=request(opts,res=>{
        // Attach an error listener immediately, including before async iteration.
        res.on('error',()=>{});
        try{
          checkVideoRawHeadersCandidate(res.rawHeaders);
          if(res.statusCode!==200)denied();
          resolve(res);
        }catch{res.destroy();reject(Error('video response rejected'));}
      });
      req.on('error',()=>reject(Error('video request unavailable')));
      req.setTimeout(VIDEO_IDLE_MS,()=>req.destroy(Error('video idle deadline')));
      req.end();
    });
    staged=await stageVideoReplyCandidate(root,{status:response.statusCode??0,headers:response.headers,body:response},controller.signal);
    if(controller.signal.aborted||!response.complete)denied();
    return staged;
  }catch{
    response?.destroy();
    if(staged)await rm(staged.directory,{recursive:true,force:true});
    denied();
  }finally{
    clearTimeout(timer);
    outer?.removeEventListener('abort',abort);
    resolver.cancel();
  }
}
