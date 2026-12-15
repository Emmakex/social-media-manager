// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Distinct cleanup authority: exact validated job, no path or provider action.
import { createPublicKey,sign,verify,type KeyObject } from 'node:crypto';
import { parseVideoReceiveTrust } from './video-receive-delegation.ts';
const hex=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const int=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v);
function deny():never{throw Error('video cleanup authorization unavailable');}
function exact(v:unknown,keys:string[]){
  if(!v||typeof v!=='object'||Array.isArray(v)||Object.getPrototypeOf(v)!==Object.prototype)deny();
  const o=v as Record<string,unknown>;
  if(Reflect.ownKeys(o).length!==keys.length||keys.some(k=>!Object.hasOwn(o,k)||!('value' in Object.getOwnPropertyDescriptor(o,k)!)))deny();return o;
}
export function parseCleanupTrust(v:unknown){
  const o=exact(v,['version','mode','epoch','publicKey']);
  if(o.mode!=='discard-validated-only')deny();
  const t=parseVideoReceiveTrust({...o,mode:'delegated-receive-only'});
  return Object.freeze({...t,mode:'discard-validated-only' as const});
}
export type CleanupTrust=ReturnType<typeof parseCleanupTrust>;
export function parseCleanupTarget(v:unknown){
  const o=exact(v,['jobId','sha256','byteLength','fingerprint']);
  if(!hex(o.jobId)||!hex(o.sha256)||!hex(o.fingerprint)||!int(o.byteLength)||o.byteLength<16||o.byteLength>160*1024*1024)deny();
  return Object.freeze({jobId:o.jobId,sha256:o.sha256,byteLength:o.byteLength,fingerprint:o.fingerprint});
}
export type CleanupTarget=ReturnType<typeof parseCleanupTarget>;
function wire(epoch:string,target:CleanupTarget,issuedAt:number,expiresAt:number){
  return Buffer.from(JSON.stringify(['smm-video-discard-validated-v1',epoch,target.jobId,target.sha256,target.byteLength,target.fingerprint,issuedAt,expiresAt]));
}
export function parseCleanupGrant(v:unknown,now:number){
  const o=exact(v,['version','operation','epoch','target','issuedAt','expiresAt','signature']);
  if(o.version!==1||o.operation!=='discard-validated-only'||!hex(o.epoch)||!int(now)||!int(o.issuedAt)||!int(o.expiresAt)||
    o.issuedAt<1||o.issuedAt>now||o.expiresAt<=now||o.expiresAt-o.issuedAt>60000||
    typeof o.signature!=='string'||!/^[a-f0-9]{128}$/.test(o.signature))deny();
  return Object.freeze({version:1 as const,operation:'discard-validated-only' as const,epoch:o.epoch,target:parseCleanupTarget(o.target),
    issuedAt:o.issuedAt,expiresAt:o.expiresAt,signature:o.signature});
}
export type CleanupGrant=ReturnType<typeof parseCleanupGrant>;
export function signCleanupGrant(t:CleanupTrust,key:KeyObject,target:CleanupTarget,now:number,expiresAt=now+60000){
  const trust=parseCleanupTrust(t),d=parseCleanupTarget(target);
  if(key.type!=='private'||key.asymmetricKeyType!=='ed25519'||createPublicKey(key).export({format:'der',type:'spki'}).toString('base64')!==trust.publicKey)deny();
  return parseCleanupGrant({version:1,operation:'discard-validated-only',epoch:trust.epoch,target:d,issuedAt:now,expiresAt,
    signature:sign(null,wire(trust.epoch,d,now,expiresAt),key).toString('hex')},now);
}
export function verifyCleanupGrant(v:unknown,t:CleanupTrust,now:number){
  const g=parseCleanupGrant(v,now),trust=parseCleanupTrust(t);
  if(g.epoch!==trust.epoch||!verify(null,wire(g.epoch,g.target,g.issuedAt,g.expiresAt),
    createPublicKey({key:Buffer.from(trust.publicKey,'base64'),format:'der',type:'spki'}),Buffer.from(g.signature,'hex')))deny();
  return g;
}
export function parseCleanupRequest(v:unknown,now:number){
  if(v&&typeof v==='object'&&(v as {operation?:unknown}).operation==='plan'){
    const o=exact(v,['version','operation','nonce']);
    if(o.version!==1||!hex(o.nonce))deny();
    return Object.freeze({version:1 as const,operation:'plan' as const,nonce:o.nonce});
  }
  const o=exact(v,['version','operation','nonce','grant']);
  if(o.version!==1||o.operation!=='discard'||!hex(o.nonce))deny();
  return Object.freeze({version:1 as const,operation:'discard' as const,nonce:o.nonce,grant:parseCleanupGrant(o.grant,now)});
}
export type CleanupRequest=ReturnType<typeof parseCleanupRequest>;
export function parseCleanupReply(v:unknown,q:CleanupRequest){
  const o=exact(v,q.operation==='plan'?['version','nonce','state','target','publicationEnabled']:['version','nonce','state','publicationEnabled']);
  if(o.version!==1||o.nonce!==q.nonce||o.publicationEnabled!==false)deny();
  if(q.operation==='plan'){
    if(o.state!=='validated')deny();
    return Object.freeze({version:1 as const,nonce:q.nonce,state:'validated' as const,target:parseCleanupTarget(o.target),publicationEnabled:false as const});
  }
  if(o.state!=='empty')deny();
  return Object.freeze({version:1 as const,nonce:q.nonce,state:'empty' as const,publicationEnabled:false as const});
}
