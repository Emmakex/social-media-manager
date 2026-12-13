// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// One read-only observation of the original completed upload. Never retry PUT
// or create a new asset or post. No caller-supplied provider ID.
import { createHash } from 'node:crypto';
import { constants as C } from 'node:fs';
import { open,lstat,realpath } from 'node:fs/promises';
import { join,resolve } from 'node:path';
import { readOwnerEnrollment } from '../providers/linkedin-enrollment-reader.ts';
import { verifyLinkedInMember } from '../providers/linkedin-identity.ts';
import { createVideoIdentityHttpsTransportCandidate,probeUploadedVideoAvailabilityCandidate } from '../providers/linkedin-video-upload-https.ts';
const sha256='cfea793ef51a216cc2e18ece0b63c63a5fa7e76acff6616f240fff2df2bb3e08';
const byteLength=149254193,parts=36,hex=/^[a-f0-9]{64}$/;
function deny():never{throw Error('video receipt rejected');}
function object(v:unknown):Record<string,unknown>{
  if(!v||typeof v!=='object'||Array.isArray(v))deny();return v as Record<string,unknown>;
}
// Future callers must derive the descriptor from trusted validated media,
// never from a caller-supplied path or provider URN.
export type ValidatedUploadDescriptor=Readonly<{sha256:string;byteLength:number}>;
function assertDescriptor(a:ValidatedUploadDescriptor){
  if(!hex.test(a.sha256)||!Number.isSafeInteger(a.byteLength)||a.byteLength<16||a.byteLength>160*1024*1024)deny();
}
export function parseUploadedVideoReceipt(text:string,owner:string,descriptor:ValidatedUploadDescriptor){
  assertDescriptor(descriptor);
  const {sha256,byteLength}=descriptor;
  if(!/^urn:li:person:[A-Za-z0-9_-]{1,128}$/.test(owner)||!text.endsWith('\n')||Buffer.byteLength(text)>1024*1024)deny();
  const lines=text.trimEnd().split('\n');
  const parts=(lines.length-7)/2;
  if(!Number.isInteger(parts)||parts<1||parts>64||parts>byteLength||parts*4*1024*1024<byteLength)deny();
  let time=0;
  const rows=lines.map(line=>{
    const row=object(JSON.parse(line));
    if(typeof row.at!=='number'||!Number.isSafeInteger(row.at)||row.at<time||row.at<1)deny();
    time=row.at;return object(row.data);
  });
  const first=rows[0],planHash=first.planHash;
  if(first.stage!=='claimed'||first.owner!==owner||first.sha256!==sha256||first.byteLength!==byteLength||
    typeof planHash!=='string'||!hex.test(planHash)||rows.slice(1).some(r=>r.planHash!==planHash))deny();
  if(rows[1].stage!=='initialize-started'||rows[2].stage!=='initialized')deny();
  const video=rows[2].video;
  if(typeof video!=='string'||!/^urn:li:video:[A-Za-z0-9_-]{1,128}$/.test(video))deny();
  const etags=new Set<string>();
  for(let i=0;i<parts;i++){
    const a=rows[3+2*i],b=rows[4+2*i];
    if(a.stage!=='part-started'||b.stage!=='part-accepted'||a.index!==i||b.index!==i||
      typeof a.partHash!=='string'||!hex.test(a.partHash)||a.partHash!==b.partHash||
      typeof b.etag!=='string'||!/^[A-Za-z0-9_./~+=-]{1,4096}$/.test(b.etag)||etags.has(b.etag))deny();
    etags.add(b.etag);
  }
  const last=rows.slice(3+2*parts);
  if(last[0].stage!=='finalize-started'||last[1].stage!=='finalized'||last[2].stage!=='availability-started'||
    !['pending','available'].includes(String(last[3].stage))||last.some(r=>r.video!==video))deny();
  return Object.freeze({video,owner,sha256,byteLength,parts});
}
export function parseCompletedVideoReceipt(text:string,owner:string){
  const r=parseUploadedVideoReceipt(text,owner,{sha256,byteLength});
  if(r.parts!==parts)deny();return r;
}
export async function readUploadedVideoReceipt(home:string,owner:string,descriptor:ValidatedUploadDescriptor){
  assertDescriptor(descriptor);
  if(!/^urn:li:person:[A-Za-z0-9_-]{1,128}$/.test(owner))deny();
  const {sha256}=descriptor;
  const root=join(home,'.smm-linkedin-video-attempts'),uid=process.getuid?.(),s=await lstat(root);
  if(uid===undefined||uid===0||resolve(root)!==root||await realpath(root)!==root||!s.isDirectory()||s.uid!==uid||(s.mode&0o7777)!==0o700)deny();
  const key=createHash('sha256').update(JSON.stringify([owner,sha256])).digest('hex');
  const path=join(root,key+'.jsonl'),f=await open(path,C.O_RDONLY|C.O_NOFOLLOW|C.O_NONBLOCK);
  try{
    const before=await f.stat({bigint:true});
    if(!before.isFile()||before.uid!==BigInt(uid)||before.nlink!==1n||(before.mode&0o7777n)!==0o600n||before.size<1n||before.size>1048576n)deny();
    const b=Buffer.alloc(Number(before.size));let n=0;
    while(n<b.length){const r=await f.read(b,n,b.length-n,n);if(!r.bytesRead)deny();n+=r.bytesRead;}
    const after=await f.stat({bigint:true}),named=await lstat(path,{bigint:true});
    for(const x of [after,named])if(x.ino!==before.ino||x.dev!==before.dev||x.mode!==before.mode||x.uid!==before.uid||x.nlink!==before.nlink||x.size!==before.size||x.mtimeNs!==before.mtimeNs||x.ctimeNs!==before.ctimeNs)deny();
    return parseUploadedVideoReceipt(new TextDecoder('utf-8',{fatal:true}).decode(b),owner,descriptor);
  }finally{await f.close();}
}
export async function readCompletedVideoReceipt(home:string,owner:string){
  const r=await readUploadedVideoReceipt(home,owner,{sha256,byteLength});
  if(r.parts!==parts)deny();return r;
}
export async function probeOriginalVideo(){
  const home='/home/ubuntu',vault=join(home,'.smm-linkedin-personal');
  const signal=AbortSignal.timeout(45000),e=await readOwnerEnrollment(vault);
  const receipt=await readCompletedVideoReceipt(home,'urn:li:person:'+e.subject);
  const m=await verifyLinkedInMember(e.credentials,createVideoIdentityHttpsTransportCandidate(e.credentials,signal));
  if(m.subject!==e.subject||m.expiresAt!==e.expiresAt||signal.aborted)deny();
  const now=await readOwnerEnrollment(vault);
  if(now.accountId!==e.accountId||now.expiresAt!==e.expiresAt||now.credentials.accessToken!==e.credentials.accessToken||now.credentials.clientId!==e.credentials.clientId||now.credentials.clientSecret!==e.credentials.clientSecret)deny();
  const state=await probeUploadedVideoAvailabilityCandidate(receipt.owner,receipt.video,e.credentials.accessToken,signal);
  return Object.freeze({state,parts:receipt.parts,byteLength:receipt.byteLength,publicationEnabled:false});
}
