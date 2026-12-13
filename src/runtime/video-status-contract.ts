// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Redacted read-only broker status. No paths, job IDs, hashes, claim tokens,
// owner data, credentials, ingestion or publication authority on this channel.
import { randomBytes } from 'node:crypto';
import { decodeVideoWorkerMessage,VIDEO_WORKER_MESSAGE_MAX } from './video-worker-contract.ts';
export const VIDEO_STATUS_FRAME_MS=3000;
function deny():never{throw Error('video status unavailable');}
function record(v:unknown,keys:readonly string[]){
  if(!v||typeof v!=='object'||Array.isArray(v)||Object.getPrototypeOf(v)!==Object.prototype)deny();
  const o=v as Record<string,unknown>;
  if(Reflect.ownKeys(o).length!==keys.length||keys.some(k=>!Object.hasOwn(o,k)||!('value' in Object.getOwnPropertyDescriptor(o,k)!)))deny();
  return o;
}
function nonce(v:unknown){if(typeof v!=='string'||!/^[a-f0-9]{64}$/.test(v))deny();return v;}
export function createVideoStatusRequest(){return Object.freeze({version:1 as const,operation:'status' as const,nonce:randomBytes(32).toString('hex')});}
export function parseVideoStatusRequest(v:unknown){
  const o=record(v,['version','operation','nonce']);
  if(o.version!==1||o.operation!=='status')deny();
  return Object.freeze({version:1 as const,operation:'status' as const,nonce:nonce(o.nonce)});
}
export type VideoStatusRequest=ReturnType<typeof parseVideoStatusRequest>;
export function redactVideoStatus(v:unknown){
  if(!v||typeof v!=='object')deny();
  const o=v as Record<string,unknown>;
  if(o.publicationEnabled!==false)deny();
  if(o.state==='recovery-required')return 'recovery-required' as const;
  if(o.state==='idle')return 'idle' as const;
  if(o.state==='validated'||o.state==='failed')return o.state;
  if(o.state==='queued'||o.state==='claimed'){
    if(typeof o.expired!=='boolean')deny();
    return o.expired?'recovery-required' as const:o.state==='queued'?'queued' as const:'validating' as const;
  }
  deny();
}
export function createVideoStatusReply(q:VideoStatusRequest,status:unknown){
  return Object.freeze({version:1 as const,nonce:parseVideoStatusRequest(q).nonce,state:redactVideoStatus(status),
    ingestionEnabled:false as const,publicationEnabled:false as const});
}
export function parseVideoStatusReply(v:unknown,q:VideoStatusRequest){
  const o=record(v,['version','nonce','state','ingestionEnabled','publicationEnabled']);
  if(o.version!==1||nonce(o.nonce)!==parseVideoStatusRequest(q).nonce||o.ingestionEnabled!==false||o.publicationEnabled!==false||
     (o.state!=='idle'&&o.state!=='queued'&&o.state!=='validating'&&o.state!=='validated'&&o.state!=='failed'&&o.state!=='recovery-required'))deny();
  return Object.freeze({version:1 as const,nonce:q.nonce,state:o.state,ingestionEnabled:false as const,publicationEnabled:false as const});
}
export function decodeVideoStatusFrame(bytes:Uint8Array){return decodeVideoWorkerMessage(bytes);}
export function encodeVideoStatusFrame(v:ReturnType<typeof createVideoStatusRequest>|ReturnType<typeof createVideoStatusReply>){
  const b=Buffer.from(JSON.stringify(v));
  if(b.byteLength>VIDEO_WORKER_MESSAGE_MAX)deny();return b;
}
