// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Offline source reader. Trusted broker UID and exclusive external flock required.
// No provider request, authorization, transport, journal writes or publication.
import { constants as C } from 'node:fs';
import { lstat,realpath,open } from 'node:fs/promises';
import { join,resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { openVideoJobJournalCandidate } from './video-job-journal.ts';
import { parseVideoInitialization } from '../providers/linkedin-rest-video-contract.ts';
import { videoIntakeRecoveryPendingCandidate } from './video-intake-recovery-marker.ts';
function deny():never{throw Error('validated video source unavailable');}
type Identity=Readonly<{sha256:string;byteLength:number}>;
type Range=Readonly<{index:number;firstByte:number;lastByte:number;sha256:string;bytes:Buffer}>;
type Consume=(range:Range)=>Promise<void>;
async function privateDir(p:string){
  const s=await lstat(p);
  if(resolve(p)!==p||await realpath(p)!==p||!s.isDirectory()||s.uid!==process.getuid?.()||(s.mode&0o7777)!==0o700)deny();
}
async function inspect(root:string,approved:Identity,init:ReturnType<typeof parseVideoInitialization>|null,
  consume:Consume|null,now:()=>number,signal?:AbortSignal,preview?:Readonly<{first:number;last:number;capture:(b:Buffer)=>void}>){
  const expected=Object.freeze({...approved});
  if(!/^[a-f0-9]{64}$/.test(expected.sha256))deny();
  await privateDir(root);await privateDir(join(root,'input'));
  const journal=await openVideoJobJournalCandidate(root,now,true);
  try{
    const original=journal.status();
    if(original.state!=='validated'||!original.receipt||original.sha256!==expected.sha256||original.byteLength!==expected.byteLength)deny();
    const path=join(root,'input','source.mp4');
    const f=await open(path,C.O_RDONLY|C.O_NOFOLLOW|C.O_NONBLOCK);
    try{
      const initial=await f.stat({bigint:true});
      const uid=process.getuid?.();
      if(uid===undefined||!initial.isFile()||initial.nlink!==1n||
         initial.uid!==BigInt(uid)||(initial.mode&0o7777n)!==0o444n||initial.size!==BigInt(expected.byteLength))deny();
      const same=(s:typeof initial)=>s.isFile()&&s.nlink===1n&&s.dev===initial.dev&&s.ino===initial.ino&&s.uid===initial.uid&&s.mode===initial.mode&&s.size===initial.size&&s.mtimeNs===initial.mtimeNs&&s.ctimeNs===initial.ctimeNs;
      const check=async()=>{
        if(signal?.aborted||(init!==null&&now()>=init.expiresAt)||await videoIntakeRecoveryPendingCandidate(root))deny();
        await privateDir(root);await privateDir(join(root,'input'));
        if(!same(await f.stat({bigint:true}))||!same(await lstat(path,{bigint:true})))deny();
        const current=journal.status();
        if(current.state!=='validated'||current.jobId!==original.jobId||current.sha256!==expected.sha256||current.byteLength!==expected.byteLength||JSON.stringify(current.receipt)!==JSON.stringify(original.receipt))deny();
      };
      async function readExact(b:Buffer,pos:number){
        let n=0;
        while(n<b.length){
          if(signal?.aborted)deny();
          const r=await f.read(b,n,b.length-n,pos+n);
          if(!r.bytesRead)deny();n+=r.bytesRead;
        }
      }
      async function verifyDigest(){
        await check();
        const h=createHash('sha256');
        const b=Buffer.alloc(64*1024);
        for(let pos=0;pos<expected.byteLength;pos+=b.length){
          const chunk=b.subarray(0,Math.min(b.length,expected.byteLength-pos));
          await readExact(chunk,pos);h.update(chunk);
        }
        if((await f.read(b,0,1,expected.byteLength)).bytesRead!==0||h.digest('hex')!==expected.sha256)deny();
        await check();
      }
      await verifyDigest();
      if(init===null){
        if(preview){
          const bytes=Buffer.alloc(preview.last-preview.first+1);
          await readExact(bytes,preview.first);await check();
          preview.capture(bytes);
        }
        return Object.freeze({byteLength:expected.byteLength,parts:0,digestVerified:true,contractOnly:true,publicationEnabled:false});
      }
      if(consume===null)deny();
      const aggregate=createHash('sha256');
      let count=0;
      for(const [index,p] of init.parts.entries()){
        await check();
        const bytes=Buffer.alloc(p.lastByte-p.firstByte+1);
        await readExact(bytes,p.firstByte);
        await check();
        aggregate.update(bytes);count+=bytes.length;
        await consume(Object.freeze({index,firstByte:p.firstByte,lastByte:p.lastByte,sha256:createHash('sha256').update(bytes).digest('hex'),bytes}));
        await check();
      }
      if(count!==expected.byteLength||aggregate.digest('hex')!==expected.sha256)deny();
      await verifyDigest();
      return Object.freeze({byteLength:count,parts:init.parts.length,digestVerified:true,contractOnly:true,publicationEnabled:false});
    }finally{await f.close();}
  }finally{journal.close();}
}

// Verify the retained original before any external asset registration.
export function verifyValidatedVideoSourceCandidate(root:string,approved:Identity,now=Date.now,signal?:AbortSignal){
  return inspect(root,approved,null,null,now,signal);
}
export function inspectValidatedVideoRangesCandidate(root:string,approved:Identity,rawInitialization:unknown,
  consume:Consume,now=Date.now,signal?:AbortSignal){
  return inspect(root,approved,parseVideoInitialization(rawInitialization,approved.byteLength,now(),'large-offline'),consume,now,signal);
}

// Broker-side only, under the same exclusive external flock as the upload reader.
// Never run in the public gateway UID. Full digest and inode checked before release.
export async function readValidatedVideoPreviewRangeCandidate(root:string,approved:Identity,first:number,last:number,now=Date.now,signal?:AbortSignal){
  const expected=Object.freeze({...approved});
  if(!Number.isSafeInteger(expected.byteLength)||expected.byteLength<16||expected.byteLength>160*1024*1024||
    !Number.isSafeInteger(first)||!Number.isSafeInteger(last)||first<0||last<first||last>=expected.byteLength||last-first+1>4*1024*1024)deny();
  let bytes:Buffer|undefined;
  await inspect(root,expected,null,null,now,signal,{first,last,capture:b=>{bytes=b;}});
  if(!bytes||signal?.aborted)deny();
  return bytes;
}
