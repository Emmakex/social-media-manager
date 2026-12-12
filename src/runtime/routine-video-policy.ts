// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Separate offline video authority. Never reads the image policy, never publishes.
import { constants as C } from 'node:fs';
import { lstat,open,realpath } from 'node:fs/promises';
import { join,resolve } from 'node:path';
import { createHash,randomBytes } from 'node:crypto';
import { ROUTINE_MEDIA_HOST,ROUTINE_MEDIA_UK_HOST } from './routine-media-policy.ts';
import { VIDEO_STAGE_MAX_BYTES } from '../providers/chatgpt-video-stage.ts';

export const VIDEO_POLICY_FILE='routine-video.json';
export const VIDEO_GRANT_MS=120_000;
export const VIDEO_ASSET_TTL_MS=30*60_000;
export const VIDEO_QUOTA_BYTES=2*VIDEO_STAGE_MAX_BYTES;
function denied():never{throw Error('video authority unavailable');}
export function parseVideoPolicyCandidate(raw:unknown){
  if(!raw||typeof raw!=='object'||Array.isArray(raw)||Object.getPrototypeOf(raw)!==Object.prototype)denied();
  const o=raw as Record<string,unknown>,keys=['mode','epoch','host','ingestionEnabled'];
  if(Reflect.ownKeys(o).length!==keys.length||keys.some(k=>!Object.hasOwn(o,k)||!('value' in Object.getOwnPropertyDescriptor(o,k)!)))denied();
  if(o.mode!=='owner-confirmed-video-v1'||typeof o.epoch!=='string'||!/^[a-f0-9]{64}$/.test(o.epoch)||
     (o.host!==ROUTINE_MEDIA_HOST&&o.host!==ROUTINE_MEDIA_UK_HOST)||typeof o.ingestionEnabled!=='boolean')denied();
  return Object.freeze({mode:o.mode,epoch:o.epoch,host:o.host,ingestionEnabled:o.ingestionEnabled});
}
export async function readVideoPolicyCandidate(root:string){
  const d=await lstat(root);
  if(resolve(root)!==root||await realpath(root)!==root||!d.isDirectory()||d.uid!==process.getuid?.()||(d.mode&0o7777)!==0o700)denied();
  const f=await open(join(root,VIDEO_POLICY_FILE),C.O_RDONLY|C.O_NOFOLLOW|C.O_NONBLOCK);
  try{
    const s=await f.stat();
    if(!s.isFile()||s.uid!==process.getuid?.()||(s.mode&0o7777)!==0o600||s.nlink!==1||s.size<1||s.size>4096)denied();
    const b=Buffer.alloc(s.size+1);let n=0;
    while(n<b.length){const r=await f.read(b,n,b.length-n,n);if(!r.bytesRead)break;n+=r.bytesRead;}
    const end=await f.stat();
    if(n!==s.size||end.size!==s.size||end.mtimeMs!==s.mtimeMs||end.ctimeMs!==s.ctimeMs)denied();
    const raw=new TextDecoder('utf-8',{fatal:true}).decode(b.subarray(0,n)),v:unknown=JSON.parse(raw);
    if(raw!==JSON.stringify(v)&&raw!==JSON.stringify(v)+'\n')denied();
    return parseVideoPolicyCandidate(v);
  }finally{await f.close();}
}
type Grant=Readonly<{host:string;epoch:string;expiresAt:number;publicationEnabled:false}>;
export function createVideoAuthorityCandidate(root:string,now=Date.now){
  const boot=randomBytes(32).toString('hex');
  let prior:string|undefined,revision=0,unavailable=true;
  const issued=new WeakSet<Grant>();
  // Serialize policy observations so concurrent reads cannot reorder revisions.
  let tail:Promise<unknown>=Promise.resolve();
  function serial<T>(fn:()=>Promise<T>):Promise<T>{
    const next=tail.then(fn,fn);tail=next.catch(()=>{});return next;
  }
  async function current(){
    try{
      const p=await readVideoPolicyCandidate(root),key=JSON.stringify(p);
      if(unavailable||key!==prior){revision++;prior=key;unavailable=false;}
      if(!p.ingestionEnabled)denied();
      return {...p,epoch:createHash('sha256').update(JSON.stringify(['smm-video-v1',boot,revision,p.epoch])).digest('hex')};
    }catch{unavailable=true;denied();}
  }
  function validDeadline(deadline:number){
    const t=now();
    if(!Number.isSafeInteger(t)||t<=0||!Number.isSafeInteger(deadline)||deadline<=t||deadline-t>VIDEO_GRANT_MS)denied();
  }
  return Object.freeze({
    issue(host:string,deadline:number):Promise<Grant>{return serial(async()=>{
      validDeadline(deadline);const p=await current();validDeadline(deadline);
      if(host!==p.host)denied();
      const grant=Object.freeze({host,epoch:p.epoch,expiresAt:deadline,publicationEnabled:false as const});
      issued.add(grant);return grant;
    });},
    check(grant:Grant):Promise<void>{return serial(async()=>{
      if(!issued.has(grant))denied();
      validDeadline(grant.expiresAt);const p=await current();validDeadline(grant.expiresAt);
      if(p.epoch!==grant.epoch||p.host!==grant.host)denied();
    });}
  });
}
// Accounting only, process-local. Reserve the entire maximum before retrieval.
// Reservations remain charged after staging until the caller confirms deletion.
// Expiry never frees disk accounting automatically. Restart/crash reconciliation
// and OS quota are mandatory separate deployment gates.
export function createVideoQuotaCandidate(now=Date.now){
  type Ticket=Readonly<{expiresAt:number;reservedBytes:number}>;
  const entries=new Map<Ticket,'active'|'retained'>();
  function time(){const t=now();if(!Number.isSafeInteger(t)||t<=0||t>Number.MAX_SAFE_INTEGER-VIDEO_ASSET_TTL_MS)denied();return t;}
  return Object.freeze({
    reserve():Ticket{
      const t=time();
      if(entries.size>=2||[...entries.values()].includes('active'))denied();
      const ticket=Object.freeze({expiresAt:t+VIDEO_ASSET_TTL_MS,reservedBytes:VIDEO_STAGE_MAX_BYTES});
      entries.set(ticket,'active');return ticket;
    },
    retain(ticket:Ticket){
      if(entries.get(ticket)!=='active'||time()>=ticket.expiresAt)denied();
      entries.set(ticket,'retained');
    },
    releaseAfterDeletion(ticket:Ticket){
      if(!entries.delete(ticket))denied();
    },
    snapshot(){
      const t=time();
      return Object.freeze({reservedBytes:entries.size*VIDEO_STAGE_MAX_BYTES,quotaBytes:VIDEO_QUOTA_BYTES,
        active:[...entries.values()].filter(x=>x==='active').length,
        retained:[...entries.values()].filter(x=>x==='retained').length,
        expired:[...entries.keys()].filter(x=>t>=x.expiresAt).length});
    }
  });
}
