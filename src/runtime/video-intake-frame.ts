// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Offline byte-stream contract for a future cross-UID socket. No URL, file path,
// credentials or publication authority. Caller independently approves the digest.
import { Readable } from 'node:stream';
import { parseSignedVideoReceiveGrant,type SignedVideoReceiveGrant } from './video-receive-delegation.ts';
import { VIDEO_STAGE_MAX_BYTES } from '../providers/chatgpt-video-stage.ts';
import { decodeVideoWorkerMessage,VIDEO_WORKER_MESSAGE_MAX } from './video-worker-contract.ts';
function deny():never{throw Error('video intake frame rejected');}
export function parseVideoIntakeHeaderCandidate(v:unknown){
  if(!v||typeof v!=='object'||Array.isArray(v)||Object.getPrototypeOf(v)!==Object.prototype)deny();
  const o=v as Record<string,unknown>,keys=['version','operation','sha256','byteLength'];
  if(Reflect.ownKeys(o).length!==keys.length||keys.some(k=>!Object.hasOwn(o,k)||!('value' in Object.getOwnPropertyDescriptor(o,k)!)))deny();
  if(o.version!==1||o.operation!=='receive'||typeof o.sha256!=='string'||!/^[a-f0-9]{64}$/.test(o.sha256)||
     typeof o.byteLength!=='number'||!Number.isSafeInteger(o.byteLength)||o.byteLength<16||o.byteLength>VIDEO_STAGE_MAX_BYTES)deny();
  return Object.freeze({version:1 as const,operation:'receive' as const,sha256:o.sha256,byteLength:o.byteLength});
}
export type VideoIntakeHeader=ReturnType<typeof parseVideoIntakeHeaderCandidate>;
export function encodeVideoIntakeHeaderCandidate(v:VideoIntakeHeader){
  const b=Buffer.from(JSON.stringify(parseVideoIntakeHeaderCandidate(v)));
  if(b.length>VIDEO_WORKER_MESSAGE_MAX)deny();
  const prefix=Buffer.alloc(4);prefix.writeUInt32BE(b.length);
  return Buffer.concat([prefix,b]);
}
export function parseDelegatedVideoIntakeHeaderCandidate(v:unknown,now:number){
  if(!v||typeof v!=='object'||Array.isArray(v)||Object.getPrototypeOf(v)!==Object.prototype)deny();
  const o=v as Record<string,unknown>;
  if(Object.keys(o).length!==3||o.version!==2||o.operation!=='delegated-receive'||!Object.hasOwn(o,'grant'))deny();
  const grant=parseSignedVideoReceiveGrant(o.grant,now);
  return Object.freeze({version:2 as const,operation:'delegated-receive' as const,grant,sha256:grant.approval.sha256,byteLength:grant.approval.byteLength});
}
export function encodeDelegatedVideoIntakeHeaderCandidate(grant:SignedVideoReceiveGrant,now:number){
  const h=parseDelegatedVideoIntakeHeaderCandidate({version:2,operation:'delegated-receive',grant},now);
  const b=Buffer.from(JSON.stringify({version:h.version,operation:h.operation,grant:h.grant}));
  if(b.length>VIDEO_WORKER_MESSAGE_MAX)deny();const p=Buffer.alloc(4);p.writeUInt32BE(b.length);return Buffer.concat([p,b]);
}
// One header then exact body, terminated by EOF. One iterator owns all input.
// Do not use on a live socket without an external bounded deadline.
export function readVideoIntakeFrameCandidate(input:Readable){return readFrame(input,parseVideoIntakeHeaderCandidate);}
export function readDelegatedVideoIntakeFrameCandidate(input:Readable,now=Date.now){return readFrame(input,v=>parseDelegatedVideoIntakeHeaderCandidate(v,now()));}
async function readFrame<H extends {byteLength:number}>(input:Readable,parse:(v:unknown)=>H){
  const iterator=input[Symbol.asyncIterator]();
  let remainder:Buffer=Buffer.alloc(0),ended=false,used=false;
  async function next(){
    const r=await iterator.next();
    if(r.done){ended=true;return Buffer.alloc(0);}
    if(!(r.value instanceof Uint8Array))deny();
    return Buffer.from(r.value.buffer,r.value.byteOffset,r.value.byteLength);
  }
  async function exact(n:number){
    const out=Buffer.alloc(n);let off=0;
    while(off<n){
      if(!remainder.length){if(ended)deny();remainder=await next();continue;}
      const k=Math.min(n-off,remainder.length);remainder.copy(out,off,0,k);off+=k;remainder=remainder.subarray(k);
    }
    return out;
  }
  try{
    const size=(await exact(4)).readUInt32BE(0);
    if(size<1||size>VIDEO_WORKER_MESSAGE_MAX)deny();
    const header=parse(decodeVideoWorkerMessage(await exact(size)));
    async function* body(){
      if(used)deny();used=true;
      let count=0;
      try{
        while(!ended||remainder.length){
          if(!remainder.length){remainder=await next();continue;}
          if(remainder.length>header.byteLength-count)deny();
          // Yield bounded pieces without copying or accumulating the entire body.
          const k=Math.min(remainder.length,64*1024),b=remainder.subarray(0,k);
          remainder=remainder.subarray(k);count+=k;yield b;
        }
        if(count!==header.byteLength){
          console.error('VIDEO_INTAKE_SHORT_EOF bodyBytes='+count+' expectedBytes='+header.byteLength);
          deny();
        }
      }finally{if(!ended)input.destroy();}
    }
    return Object.freeze({header,body:body(),close(){input.destroy();}});
  }catch{input.destroy();deny();}
}
