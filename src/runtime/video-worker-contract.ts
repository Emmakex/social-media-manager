// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Private broker/worker message contract. No native decoder import, IPC listener,
// network, arbitrary path or publication authority.
import { randomBytes } from 'node:crypto';
import { VIDEO_STAGE_MAX_BYTES } from '../providers/chatgpt-video-stage.ts';

export const VIDEO_WORKER_MESSAGE_MAX=4096;
export const VIDEO_WORKER_JOB_MS=360_000;
function deny():never{throw Error('video worker message rejected');}
function object(v:unknown,keys:readonly string[]){
  if(!v||typeof v!=='object'||Array.isArray(v)||Object.getPrototypeOf(v)!==Object.prototype)deny();
  const o=v as Record<string,unknown>;
  if(Reflect.ownKeys(o).length!==keys.length||keys.some(k=>!Object.hasOwn(o,k)||!('value' in Object.getOwnPropertyDescriptor(o,k)!)))deny();
  return o;
}
function hex(v:unknown){
  if(typeof v!=='string'||!/^[a-f0-9]{64}$/.test(v))deny();return v;
}
function integer(v:unknown,min:number,max:number){
  if(typeof v!=='number'||!Number.isSafeInteger(v)||v<min||v>max)deny();return v;
}
function number(v:unknown,min:number,max:number){
  if(typeof v!=='number'||!Number.isFinite(v)||v<min||v>max)deny();return v;
}
export function parseVideoWorkerRequest(v:unknown,now:number){
  const o=object(v,['version','jobId','sha256','byteLength','expiresAt']);
  if(o.version!==1)deny();
  integer(now,1,Number.MAX_SAFE_INTEGER-VIDEO_WORKER_JOB_MS);
  return Object.freeze({version:1 as const,jobId:hex(o.jobId),sha256:hex(o.sha256),
    byteLength:integer(o.byteLength,16,VIDEO_STAGE_MAX_BYTES),
    expiresAt:integer(o.expiresAt,now+1,now+VIDEO_WORKER_JOB_MS)});
}
export type VideoWorkerRequest=ReturnType<typeof parseVideoWorkerRequest>;
export function createVideoWorkerRequest(sha256:string,byteLength:number,now:number){
  return parseVideoWorkerRequest({version:1,jobId:randomBytes(32).toString('hex'),sha256,byteLength,expiresAt:now+VIDEO_WORKER_JOB_MS},now);
}
// Worker receives an independently mounted fixed /input/source.mp4. Neither
// request nor receipt may carry file paths, URLs, credentials or command text.
export function parseVideoWorkerReceipt(v:unknown,request:VideoWorkerRequest,now:number){
  const q=parseVideoWorkerRequest(request,now);
  const o=object(v,['version','jobId','sha256','byteLength','decoderVerified','publicationEnabled','width','height','duration','fps','videoCodec','audioCodec','channels','sampleRate']);
  if(o.version!==1||o.jobId!==q.jobId||o.sha256!==q.sha256||o.byteLength!==q.byteLength||
    o.decoderVerified!==true||o.publicationEnabled!==false||o.videoCodec!=='h264'||o.audioCodec!=='aac')deny();
  const width=integer(o.width,128,1920),height=integer(o.height,128,1920);
  if(width%2||height%2||width*height>1920*1080)deny();
  const sampleRate=integer(o.sampleRate,44100,48000);
  if(sampleRate!==44100&&sampleRate!==48000)deny();
  return Object.freeze({version:1 as const,jobId:q.jobId,sha256:q.sha256,byteLength:q.byteLength,
    decoderVerified:true as const,publicationEnabled:false as const,width,height,
    duration:number(o.duration,1,300),fps:number(o.fps,15,60),videoCodec:'h264' as const,audioCodec:'aac' as const,
    channels:integer(o.channels,1,2),sampleRate});
}
export type VideoWorkerReceipt=ReturnType<typeof parseVideoWorkerReceipt>;
export function decodeVideoWorkerMessage(bytes:Uint8Array):unknown{
  if(!(bytes instanceof Uint8Array)||bytes.byteLength<2||bytes.byteLength>VIDEO_WORKER_MESSAGE_MAX)deny();
  const s=new TextDecoder('utf-8',{fatal:true}).decode(bytes);
  const v:unknown=JSON.parse(s);
  // Canonical form rejects duplicate keys, alternate escapes and extra frames.
  if(s!==JSON.stringify(v))deny();
  return v;
}
export function encodeVideoWorkerMessage(v:VideoWorkerRequest|VideoWorkerReceipt){
  const b=Buffer.from(JSON.stringify(v));
  if(b.byteLength>VIDEO_WORKER_MESSAGE_MAX)deny();return b;
}
// Local prototype for asynchronous processing: one active validation, no
// request held across the public gateway's 120s timeout. Caller must authenticate
// the worker channel, enforce exclusive durable claim and own asset cleanup.
// No receipt grants upload or publication. Restart intentionally loses state.
export function createVideoWorkerMailboxCandidate(now=Date.now){
  let active:VideoWorkerRequest|undefined;
  return Object.freeze({
    begin(sha256:string,byteLength:number){
      if(active)deny();
      active=createVideoWorkerRequest(sha256,byteLength,now());return active;
    },
    complete(raw:unknown){
      if(!active)deny();
      const receipt=parseVideoWorkerReceipt(raw,active,now());
      active=undefined;return receipt;
    },
    abandon(jobId:string){
      if(!active||active.jobId!==jobId)deny();
      active=undefined;
    },
    status(){
      return !active?'idle' as const:now()>=active.expiresAt?'expired' as const:'pending' as const;
    }
  });
}
