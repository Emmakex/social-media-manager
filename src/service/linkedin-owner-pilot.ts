// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// One owner-only pilot, no MCP tool, no automatic approval or repeat submission.
import { createHash } from 'node:crypto';
import { lstat,realpath,mkdir,open } from 'node:fs/promises';
import { constants } from 'node:fs';
import { dirname,join,resolve } from 'node:path';
import type { Outcome } from '../service/publication-service.ts';
import type { ClaimedText } from '../providers/linkedin-text.ts';
const workspaceId='smm-owner-workspace';
type Plan=Readonly<ClaimedText & {hash:string}>;
const hash=(p:ClaimedText)=>createHash('sha256').update(JSON.stringify([p.workspaceId,p.accountId,p.text,p.visibility,p.expiresAt])).digest('hex');
const validAccount=(s:unknown):s is string=>typeof s==='string'&&/^linkedin-personal:[a-f0-9]{64}$/.test(s);
const validText=(s:unknown):s is string=>typeof s==='string'&&!!s.trim()&&Array.from(s).length<=3000&&
  !/[\p{Cf}\p{Cs}\x00-\x08\x0b-\x1f\x7f-\x9f]/u.test(s);
async function privateDir(dir:string){
  const s=await lstat(dir);
  if(!s.isDirectory()||s.uid!==process.getuid?.()||(s.mode&0o777)!==0o700||await realpath(dir)!==resolve(dir))throw Error('unsafe pilot directory');
}
async function syncDir(dir:string){const f=await open(dir,constants.O_RDONLY|constants.O_DIRECTORY|constants.O_NOFOLLOW);try{await f.sync();}finally{await f.close();}}
async function persist(dir:string,name:string,x:unknown){
  const f=await open(join(dir,name),constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600);
  try{await f.writeFile(JSON.stringify(x)+'\n');await f.sync();}finally{await f.close();}
  await syncDir(dir);
}
async function read(dir:string,name:string){
  const f=await open(join(dir,name),constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
  try{const s=await f.stat();if(!s.isFile()||s.uid!==process.getuid?.()||(s.mode&0o777)!==0o600||s.size>32768)throw Error('unsafe pilot record');
    const b=Buffer.alloc(32769);let n=0;while(n<b.length){const r=await f.read(b,n,b.length-n,n);if(!r.bytesRead)break;n+=r.bytesRead;}
    if(n!==s.size||n>32768)throw Error('invalid pilot record');return JSON.parse(b.subarray(0,n).toString('utf8')) as unknown;
  }finally{await f.close();}
}
export async function preparePilot(dir:string,accountId:string,text:string,now=Date.now):Promise<Plan>{
  if(!validAccount(accountId)||!validText(text))throw Error('invalid pilot content');
  const parent=dirname(dir),s=await lstat(parent);
  if(!s.isDirectory()||s.uid!==process.getuid?.()||(s.mode&0o022)!==0||await realpath(parent)!==resolve(parent))throw Error('unsafe parent');
  const snapshot={workspaceId,accountId,text,visibility:'PUBLIC' as const,expiresAt:now()+15*60_000};
  const p={...snapshot,hash:hash(snapshot)};
  await mkdir(dir,{mode:0o700});await syncDir(parent);
  await persist(dir,'plan.json',p);return Object.freeze(p);
}
export async function readPilot(dir:string):Promise<Plan>{
  await privateDir(dir);const x=await read(dir,'plan.json');
  if(!x||typeof x!=='object'||Array.isArray(x))throw Error('invalid plan');
  const p=x as Plan;
  if(Object.keys(p).length!==6||p.workspaceId!==workspaceId||!validAccount(p.accountId)||!validText(p.text)||
    p.visibility!=='PUBLIC'||!Number.isSafeInteger(p.expiresAt)||p.hash!==hash(p))throw Error('plan integrity failure');
  return Object.freeze({...p});
}
export async function executePilot(dir:string,approvedHash:string,accountId:string,submit:(p:ClaimedText)=>Promise<Outcome>,now=Date.now){
  const p=await readPilot(dir);
  if(p.hash!==approvedHash||p.accountId!==accountId||p.expiresAt<=now())throw Error('approval, account or expiry mismatch');
  // O_EXCL claim is permanently retained even on failure. Persist and sync before any provider call.
  await persist(dir,'claim.json',{hash:p.hash,actor:'smm-owner',approvedAt:now(),state:'submitting'});
  let outcome:Outcome;
  try{
    const r=await submit(p);
    outcome=r.state==='accepted'&&/^urn:li:(?:share|ugcPost):[0-9]{1,30}$/.test(r.providerId)?
      {state:'accepted',providerId:r.providerId}:r.state==='failed'?{state:'failed'}:{state:'unknown'};
  }catch{outcome={state:'unknown'};}
  const receipt={...outcome,hash:p.hash,verified:false,completedAt:now()};
  try{await persist(dir,'receipt.json',receipt);}catch{return {state:'unknown' as const,verified:false,reconciliationRequired:true};}
  return receipt;
}
