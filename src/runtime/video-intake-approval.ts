// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Offline one-shot broker approval contract. The file is provisioned/revoked
// independently by the owner/operator; never created from an MCP wire header.
import { constants as C } from 'node:fs';
import { lstat,realpath,open } from 'node:fs/promises';
import { join,resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { VIDEO_STAGE_MAX_BYTES } from '../providers/chatgpt-video-stage.ts';
export const VIDEO_APPROVAL_MAX_MS=120_000;
const NAME='video-intake-approval.json';
function deny():never{throw Error('video intake approval unavailable');}
export function parseVideoIntakeApprovalCandidate(v:unknown,now:number){
  if(!v||typeof v!=='object'||Array.isArray(v)||Object.getPrototypeOf(v)!==Object.prototype)deny();
  const o=v as Record<string,unknown>,keys=['version','purpose','approvalId','sha256','byteLength','issuedAt','expiresAt'];
  if(Reflect.ownKeys(o).length!==keys.length||keys.some(k=>!Object.hasOwn(o,k)||!('value' in Object.getOwnPropertyDescriptor(o,k)!)))deny();
  const {approvalId,sha256,byteLength,issuedAt,expiresAt}=o;
  if(o.version!==1||o.purpose!=='receive-only'||typeof approvalId!=='string'||!/^[a-f0-9]{64}$/.test(approvalId)||
     typeof sha256!=='string'||!/^[a-f0-9]{64}$/.test(sha256)||typeof byteLength!=='number'||!Number.isSafeInteger(byteLength)||
     byteLength<16||byteLength>VIDEO_STAGE_MAX_BYTES||typeof issuedAt!=='number'||typeof expiresAt!=='number'||
     !Number.isSafeInteger(now)||now<1||!Number.isSafeInteger(issuedAt)||issuedAt<1||!Number.isSafeInteger(expiresAt)||
     issuedAt>now||expiresAt<=now||expiresAt-issuedAt>VIDEO_APPROVAL_MAX_MS)deny();
  return Object.freeze({version:1 as const,purpose:'receive-only' as const,approvalId,sha256,byteLength,issuedAt,expiresAt});
}
export type Approval=ReturnType<typeof parseVideoIntakeApprovalCandidate>;
async function read(root:string,now:()=>number,owner:number){
  const d=await lstat(root);
  if(resolve(root)!==root||await realpath(root)!==root||!d.isDirectory()||d.uid!==owner||
     (d.mode&0o7777)!==0o755)deny();
  const path=join(root,NAME),f=await open(path,C.O_RDONLY|C.O_NOFOLLOW|C.O_NONBLOCK);
  try{
    const before=await f.stat({bigint:true});
    if(!before.isFile()||before.uid!==BigInt(owner)||before.nlink!==1n||
       (before.mode&0o7777n)!==0o444n||before.size<1n||before.size>4096n)deny();
    const b=Buffer.alloc(Number(before.size)+1);let n=0;
    while(n<b.length){const r=await f.read(b,n,b.length-n,n);if(!r.bytesRead)break;n+=r.bytesRead;}
    const same=(s:typeof before)=>s.isFile()&&s.dev===before.dev&&s.ino===before.ino&&s.uid===before.uid&&s.mode===before.mode&&
      s.nlink===before.nlink&&s.size===before.size&&s.mtimeNs===before.mtimeNs&&s.ctimeNs===before.ctimeNs;
    if(n!==Number(before.size)||!same(await f.stat({bigint:true}))||!same(await lstat(path,{bigint:true})))deny();
    const raw=new TextDecoder('utf-8',{fatal:true}).decode(b.subarray(0,n)),value:unknown=JSON.parse(raw);
    if(raw!==JSON.stringify(value)&&raw!==JSON.stringify(value)+'\n')deny();
    const approval=parseVideoIntakeApprovalCandidate(value,now());
    const fingerprint=createHash('sha256').update(JSON.stringify([String(before.dev),String(before.ino),
      String(before.mtimeNs),String(before.ctimeNs),raw])).digest('hex');
    return {approval,fingerprint};
  }finally{await f.close();}
}
// Same-process authorization rechecks only. Durable one-shot consumption
// across restarts must be supplied by the future root-owned launcher/journal.
export async function openVideoIntakeApprovalCandidate(root:string,now=Date.now,owner=0){
  const first=await read(root,now,owner);
  let revoked=false;
  async function check(){
    if(revoked)deny();
    try{const current=await read(root,now,owner);if(current.fingerprint!==first.fingerprint)deny();}
    catch{revoked=true;deny();}
  }
  const approved:Pick<Approval,'sha256'|'byteLength'>=Object.freeze({sha256:first.approval.sha256,byteLength:first.approval.byteLength});
  // The durable ledger is trusted local code, never a remote callback.
  let attempted=false;
  async function consume(ledger:{consume(raw:unknown):{consumed:true;publicationEnabled:false}}){
    if(attempted)deny();attempted=true;
    await check();
    const r=ledger.consume(first.approval);
    if(r.consumed!==true||r.publicationEnabled!==false)deny();
    await check();
    return approved;
  }
  return Object.freeze({approved,expiresAt:first.approval.expiresAt,check,consume});
}
