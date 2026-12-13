// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Unmounted owner-only range response candidate. No filesystem path or URL
// accepted from browser. Trusted broker port MUST hold its exclusive flock,
// enforce source digest and inode checks, and use authenticated bounded IPC.
import type { Context } from '../service/publication-service.ts';
import type { OwnerVideoReviewService } from '../service/owner-video-review.ts';
const MAX=4*1024*1024;
type Descriptor=Readonly<{sha256:string;byteLength:number}>;
type Read=(descriptor:Descriptor,first:number,last:number,signal:AbortSignal)=>Promise<Buffer>;
type Request=Readonly<{context:Context;token:string;draftId:string;planId:string;hash:string;range:string;signal:AbortSignal}>;
function deny():never{throw Error('video preview unavailable');}
export function parsePreviewRange(range:string,length:number){
  if(!Number.isSafeInteger(length)||length<16||length>160*1024*1024||typeof range!=='string'||range.length>32)deny();
  const m=/^bytes=(0|[1-9][0-9]{0,8})-(0|[1-9][0-9]{0,8})?$/.exec(range);
  if(!m)deny();
  const first=Number(m[1]),end=m[2]===undefined?length-1:Number(m[2]);
  if(first>=length||end<first)deny();
  return Object.freeze({first,last:Math.min(end,length-1,first+MAX-1)});
}
export class OwnerVideoPreviewCandidate{
  #service:Pick<OwnerVideoReviewService,'previewDescriptor'>;
  #read:Read;
  #busy=false;
  constructor(service:Pick<OwnerVideoReviewService,'previewDescriptor'>,read:Read){this.#service=service;this.#read=read;}
  async range(r:Request){
    if(this.#busy||r.signal.aborted)deny();
    this.#busy=true;
    try{
      const get=()=>this.#service.previewDescriptor(r.context,r.token,r.draftId,r.planId,r.hash);
      const before=await get();
      const p=parsePreviewRange(r.range,before.video.byteLength);
      const signal=AbortSignal.any([r.signal,AbortSignal.timeout(15000)]);
      if(signal.aborted)deny();
      const raw=await this.#read(before.video,p.first,p.last,signal);
      if(!Buffer.isBuffer(raw)||raw.length!==p.last-p.first+1||signal.aborted)deny();
      const bytes=Buffer.from(raw);
      const after=await get();
      if(signal.aborted||JSON.stringify(before)!==JSON.stringify(after))deny();
      return Object.freeze({status:206 as const,headers:Object.freeze({'content-type':'video/mp4',
        'content-length':String(bytes.length),'content-range':'bytes '+p.first+'-'+p.last+'/'+before.video.byteLength,
        'accept-ranges':'bytes','cache-control':'private, no-store','x-content-type-options':'nosniff',
        'cross-origin-resource-policy':'same-origin','referrer-policy':'no-referrer'}),body:bytes});
    }finally{this.#busy=false;}
  }
}
