// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Root-pinned delegated receive authority. No provider, URL, path or publication
// authority in the signed message. A delegated signer is part of the TCB.
import { createPublicKey,createPrivateKey,sign,verify,randomBytes,type KeyObject } from 'node:crypto';
import { constants as C } from 'node:fs';
import { lstat,open,realpath } from 'node:fs/promises';
import { join,resolve } from 'node:path';
import { parseVideoIntakeApprovalCandidate,type Approval,VIDEO_APPROVAL_MAX_MS } from './video-intake-approval.ts';
const hex=/^[a-f0-9]{64}$/;
function deny():never{throw Error('delegated video receive authority unavailable');}
function exact(v:unknown,keys:string[]){
  if(!v||typeof v!=='object'||Array.isArray(v)||Object.getPrototypeOf(v)!==Object.prototype)deny();
  const o=v as Record<string,unknown>;
  if(Reflect.ownKeys(o).length!==keys.length||keys.some(k=>!Object.hasOwn(o,k)||!('value' in Object.getOwnPropertyDescriptor(o,k)!)))deny();
  return o;
}
export function parseVideoReceiveTrust(raw:unknown){
  const o=exact(raw,['version','mode','epoch','publicKey']);
  if(o.version!==1||o.mode!=='delegated-receive-only'||typeof o.epoch!=='string'||!hex.test(o.epoch)||
    typeof o.publicKey!=='string'||o.publicKey.length!==60)deny();
  const bytes=Buffer.from(o.publicKey as string,'base64');
  if(bytes.length!==44||bytes.toString('base64')!==o.publicKey)deny();
  const key=createPublicKey({key:bytes,type:'spki',format:'der'});
  if(key.asymmetricKeyType!=='ed25519'||!Buffer.from(key.export({type:'spki',format:'der'})).equals(bytes))deny();
  return Object.freeze({version:1 as const,mode:'delegated-receive-only' as const,epoch:o.epoch as string,publicKey:o.publicKey as string});
}
export type VideoReceiveTrust=ReturnType<typeof parseVideoReceiveTrust>;
function wire(epoch:string,a:Approval){
  return Buffer.from(JSON.stringify(['smm-video-receive-delegation-v1',epoch,a.version,a.purpose,a.approvalId,a.sha256,a.byteLength,a.issuedAt,a.expiresAt]));
}
export function parseSignedVideoReceiveGrant(raw:unknown,now:number){
  const o=exact(raw,['version','epoch','approval','signature']);
  if(o.version!==1||typeof o.epoch!=='string'||!hex.test(o.epoch)||typeof o.signature!=='string'||!/^[a-f0-9]{128}$/.test(o.signature))deny();
  return Object.freeze({version:1 as const,epoch:o.epoch,approval:parseVideoIntakeApprovalCandidate(o.approval,now),signature:o.signature});
}
export type SignedVideoReceiveGrant=ReturnType<typeof parseSignedVideoReceiveGrant>;
export function signVideoReceiveGrantCandidate(trust:VideoReceiveTrust,privateKey:KeyObject,descriptor:Readonly<{sha256:string;byteLength:number}>,now:number,expiresAt=now+VIDEO_APPROVAL_MAX_MS){
  const t=parseVideoReceiveTrust(trust);
  if(privateKey.type!=='private'||privateKey.asymmetricKeyType!=='ed25519'||
    createPublicKey(privateKey).export({format:'der',type:'spki'}).toString('base64')!==t.publicKey)deny();
  const approval=parseVideoIntakeApprovalCandidate({version:1,purpose:'receive-only',approvalId:randomBytes(32).toString('hex'),
    sha256:descriptor.sha256,byteLength:descriptor.byteLength,issuedAt:now,expiresAt},now);
  return parseSignedVideoReceiveGrant({version:1,epoch:t.epoch,approval,signature:sign(null,wire(t.epoch,approval),privateKey).toString('hex')},now);
}
export function verifySignedVideoReceiveGrant(raw:unknown,trust:VideoReceiveTrust,now:number){
  const t=parseVideoReceiveTrust(trust),g=parseSignedVideoReceiveGrant(raw,now);
  if(g.epoch!==t.epoch||!verify(null,wire(g.epoch,g.approval),createPublicKey({key:Buffer.from(t.publicKey,'base64'),type:'spki',format:'der'}),Buffer.from(g.signature,'hex')))deny();
  return g;
}
async function fixedFile(root:string,name:string,uid:number,dirMode:number,fileMode:number,max:number){
  const d=await lstat(root);
  if(resolve(root)!==root||await realpath(root)!==root||!d.isDirectory()||d.uid!==uid||(d.mode&0o7777)!==dirMode)deny();
  const path=join(root,name),f=await open(path,C.O_RDONLY|C.O_NOFOLLOW|C.O_NONBLOCK);
  try{
    const a=await f.stat({bigint:true});
    if(!a.isFile()||a.uid!==BigInt(uid)||a.nlink!==1n||(a.mode&0o7777n)!==BigInt(fileMode)||a.size<1n||a.size>BigInt(max))deny();
    const b=Buffer.alloc(Number(a.size)+1);let n=0;
    while(n<b.length){const r=await f.read(b,n,b.length-n,n);if(!r.bytesRead)break;n+=r.bytesRead;}
    const same=(z:typeof a)=>z.dev===a.dev&&z.ino===a.ino&&z.uid===a.uid&&z.nlink===a.nlink&&z.mode===a.mode&&z.size===a.size&&z.mtimeNs===a.mtimeNs&&z.ctimeNs===a.ctimeNs;
    if(n!==Number(a.size)||!same(await f.stat({bigint:true}))||!same(await lstat(path,{bigint:true})))deny();
    return {bytes:b.subarray(0,n),fingerprint:[a.dev,a.ino,a.ctimeNs,a.mtimeNs].map(String).join(':')};
  }finally{await f.close();}
}
// Root can disable or rotate the delegation independently, including while
// bytes are flowing. Missing/replaced config fails closed. Legacy approval
// remains a separate protocol and cannot authorize a delegated frame.
export async function readInstalledVideoReceiveTrustCandidate(){
  const f=await fixedFile('/etc/smm-video-intake','delegated-receive.json',0,0o755,0o444,4096);
  const text=new TextDecoder('utf-8',{fatal:true}).decode(f.bytes),raw:unknown=JSON.parse(text);
  if(text!==JSON.stringify(raw)+'\n')deny();
  return {trust:parseVideoReceiveTrust(raw),fingerprint:f.fingerprint};
}
export async function readInstalledVideoReceiveSigningKeyCandidate(root:string){
  const uid=process.getuid?.();if(!uid||uid===65534)deny();
  const f=await fixedFile(root,'video-receive-key.der',uid,0o700,0o600,128);
  try{
    const k=createPrivateKey({key:f.bytes,type:'pkcs8',format:'der'});
    if(k.asymmetricKeyType!=='ed25519')deny();return k;
  }finally{f.bytes.fill(0);}
}
type TrustReader=()=>Promise<{trust:VideoReceiveTrust;fingerprint:string}>;
export async function openSignedVideoReceiveAuthorityCandidate(raw:unknown,read:TrustReader=readInstalledVideoReceiveTrustCandidate,now=Date.now){
  const first=await read(),g=verifySignedVideoReceiveGrant(raw,first.trust,now());
  let revoked=false,attempted=false;
  async function check(){
    if(revoked)deny();
    try{
      const latest=await read();
      if(latest.fingerprint!==first.fingerprint||JSON.stringify(latest.trust)!==JSON.stringify(first.trust))deny();
      verifySignedVideoReceiveGrant(g,latest.trust,now());
    }catch{revoked=true;deny();}
  }
  const approved=Object.freeze({sha256:g.approval.sha256,byteLength:g.approval.byteLength});
  return Object.freeze({approved,expiresAt:g.approval.expiresAt,check,async consume(ledger:{consume(raw:unknown):{consumed:true;publicationEnabled:false}}){
    if(attempted)deny();attempted=true;await check();
    const r=ledger.consume(g.approval);if(r.consumed!==true||r.publicationEnabled!==false)deny();
    await check();return approved;
  }});
}

// Separate root pin and separate private key: receive authority cannot delete.
export async function readInstalledVideoCleanupTrustCandidate(){
  const f=await fixedFile('/etc/smm-video-intake','delegated-cleanup.json',0,0o755,0o444,4096);
  const text=new TextDecoder('utf-8',{fatal:true}).decode(f.bytes),raw=JSON.parse(text);
  if(text!==JSON.stringify(raw)+'\n'||raw?.mode!=='discard-validated-only')deny();
  const t=parseVideoReceiveTrust({...raw,mode:'delegated-receive-only'});
  return {trust:Object.freeze({...t,mode:'discard-validated-only' as const}),fingerprint:f.fingerprint};
}
export async function readInstalledVideoCleanupSigningKeyCandidate(root:string){
  const uid=process.getuid?.();if(!uid||uid===65534)deny();
  const f=await fixedFile(root,'video-cleanup-key.der',uid,0o700,0o600,128);
  try{
    const k=createPrivateKey({key:f.bytes,type:'pkcs8',format:'der'});
    if(k.asymmetricKeyType!=='ed25519')deny();return k;
  }finally{f.bytes.fill(0);}
}
