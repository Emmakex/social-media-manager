// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// One-time local operator opt-in, not a publication grant. No write path in MCP or web.
import { constants as C } from 'node:fs';
import { lstat,open,realpath } from 'node:fs/promises';
import { join,resolve } from 'node:path';
import { createHash,randomBytes } from 'node:crypto';
import type { MediaPolicy } from '../service/media-ingestion.ts';
export const ROUTINE_POLICY='routine-media.json';
export const ROUTINE_MEDIA_HOST='oaisdmntprnortheu.blob.core.windows.net';
export const ROUTINE_MEDIA_UK_HOST='oaisdmntprukwest.blob.core.windows.net';
export const ROUTINE_REQUEST_MS=120000;
export function parseRoutineMediaPolicy(raw:unknown){
  if(!raw||typeof raw!=='object'||Array.isArray(raw)||Object.getPrototypeOf(raw)!==Object.prototype)throw Error('invalid routine policy');
  const o=raw as Record<string,unknown>;
  const v2=o.mode==='owner-confirmed-media-v2';
  const keys=['mode','epoch',v2?'hosts':'host','ingestionEnabled','executionEnabled'];
  if(Reflect.ownKeys(o).length!==keys.length||keys.some(k=>!Object.hasOwn(o,k)||!('value' in Object.getOwnPropertyDescriptor(o,k)!))||
     (!v2&&o.mode!=='owner-confirmed-media-v1')||typeof o.epoch!=='string'||!/^[a-f0-9]{64}$/.test(o.epoch)||
     typeof o.ingestionEnabled!=='boolean'||typeof o.executionEnabled!=='boolean')throw Error('invalid routine policy');
  // v1 retains its original authority. v2 requires an explicit local operator
  // migration; only these two exact destinations are accepted in this order.
  if(v2?(!Array.isArray(o.hosts)||o.hosts.length!==2||o.hosts[0]!==ROUTINE_MEDIA_HOST||o.hosts[1]!==ROUTINE_MEDIA_UK_HOST):o.host!==ROUTINE_MEDIA_HOST)throw Error('invalid routine destinations');
  const allowedHosts=Object.freeze(v2?[ROUTINE_MEDIA_HOST,ROUTINE_MEDIA_UK_HOST]:[ROUTINE_MEDIA_HOST]);
  return Object.freeze({epoch:o.epoch,host:ROUTINE_MEDIA_HOST,allowedHosts,ingestionEnabled:o.ingestionEnabled,executionEnabled:o.executionEnabled});
}
export async function readRoutineMediaPolicy(dir:string){
  const root=await lstat(dir);
  if(resolve(dir)!==dir||await realpath(dir)!==dir||!root.isDirectory()||root.uid!==process.getuid?.()||(root.mode&0o7777)!==0o700)throw Error('unsafe routine root');
  const f=await open(join(dir,ROUTINE_POLICY),C.O_RDONLY|C.O_NOFOLLOW|C.O_NONBLOCK);
  try{
    const s=await f.stat();
    if(!s.isFile()||s.uid!==process.getuid?.()||(s.mode&0o7777)!==0o600||s.nlink!==1||s.size<1||s.size>4096)throw Error('unsafe routine policy');
    const buf=Buffer.alloc(s.size+1);let n=0;
    while(n<buf.length){const read=await f.read(buf,n,buf.length-n,n);if(!read.bytesRead)break;n+=read.bytesRead;}
    if(n!==s.size)throw Error('routine policy changed');
    const raw=new TextDecoder('utf-8',{fatal:true}).decode(buf.subarray(0,n)),v:unknown=JSON.parse(raw);
    if(raw!==JSON.stringify(v)&&raw!==JSON.stringify(v)+'\n')throw Error('noncanonical routine policy');
    return parseRoutineMediaPolicy(v);
  }finally{await f.close();}
}
// A restart invalidates outstanding grants. A new operator epoch invalidates
// outstanding requests. Neither this epoch nor the policy authorizes a post.
export function createRoutineMediaAuthority(dir:string,now=Date.now){
  const boot=randomBytes(32).toString('hex');
  let priorEpoch:string|undefined,revision=0,unavailable=false;
  async function current(){
    try{
      const p=await readRoutineMediaPolicy(dir);
      // Any observed removal, invalidation, or change invalidates old authority.
      const key=JSON.stringify(p);
      if(unavailable||priorEpoch!==key){revision++;priorEpoch=key;unavailable=false;}
      return {...p,epoch:createHash('sha256').update(JSON.stringify(['smm-routine-media-v1',boot,revision,p.epoch])).digest('hex')};
    }catch{unavailable=true;throw Error('routine policy unavailable');}
  }
  return Object.freeze({
    async ingestion(deadline:number):Promise<MediaPolicy>{
      const p=await current(),t=now();
      if(!p.ingestionEnabled||!Number.isSafeInteger(deadline)||!Number.isSafeInteger(t)||t<=0||deadline<=t||deadline-t>ROUTINE_REQUEST_MS)throw Error('routine ingestion disabled');
      return Object.freeze({enabled:true,epoch:p.epoch,host:p.host,allowedHosts:p.allowedHosts,expiresAt:deadline});
    },
    async executionEpoch(){
      try{const p=await current();return p.executionEnabled?p.epoch:null;}catch{return null;}
    }
  });
}
