// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Dedicated broker lifecycle candidate. No gateway exposure or publication.
import { constants as C } from 'node:fs';
import { lstat,realpath,open } from 'node:fs/promises';
import { join,resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { openVideoJobJournalCandidate } from './video-job-journal.ts';
import { requestSystemdVideoDecoderCandidate } from './video-worker-socket.ts';
import { parseVideoWorkerReceipt,type VideoWorkerRequest } from './video-worker-contract.ts';
import { VIDEO_STAGE_MAX_BYTES } from '../providers/chatgpt-video-stage.ts';

const PRODUCTION_ROOT='/var/lib/smm-video-broker';
function deny():never{throw Error('video controller rejected or unavailable');}
async function privateDir(path:string){
  const s=await lstat(path);
  if(resolve(path)!==path||await realpath(path)!==path||!s.isDirectory()||
    s.uid!==process.getuid?.()||(s.mode&0o7777)!==0o700)deny();
}
async function inspectInput(root:string){
  await privateDir(root);
  const input=join(root,'input');
  await privateDir(input);
  const path=join(input,'source.mp4');
  const f=await open(path,C.O_RDONLY|C.O_NOFOLLOW|C.O_NONBLOCK);
  try{
    const before=await f.stat({bigint:true});
    const uid=process.getuid?.();
    if(uid===undefined||!before.isFile()||before.nlink!==1n||
      (before.uid!==0n&&before.uid!==BigInt(uid))||(before.mode&0o7777n)!==0o444n||
      before.size<16n||before.size>BigInt(VIDEO_STAGE_MAX_BYTES))deny();
    const length=Number(before.size),buf=Buffer.alloc(64*1024),hash=createHash('sha256');
    let n=0;
    while(n<length){
      const r=await f.read(buf,0,Math.min(buf.length,length-n),n);
      if(!r.bytesRead)deny();hash.update(buf.subarray(0,r.bytesRead));n+=r.bytesRead;
    }
    if((await f.read(buf,0,1,length)).bytesRead!==0)deny();
    const after=await f.stat({bigint:true}),named=await lstat(path,{bigint:true});
    const same=(s:typeof before)=>s.isFile()&&s.nlink===1n&&s.dev===before.dev&&s.ino===before.ino&&
      s.size===before.size&&s.uid===before.uid&&s.mode===before.mode&&
      s.mtimeNs===before.mtimeNs&&s.ctimeNs===before.ctimeNs;
    if(!same(after)||!same(named))deny();
    return {sha256:hash.digest('hex'),byteLength:length,dev:before.dev,ino:before.ino,mtime:before.mtimeNs,ctime:before.ctimeNs};
  }finally{await f.close();}
}
type Execute=(q:VideoWorkerRequest)=>Promise<unknown>;
// The root and executor are trusted local configuration, never MCP arguments.
// No deletion/recovery methods: an EOF is not proof of worker termination.
export async function openVideoFixedInputControllerCandidate(root:string,execute:Execute,now=Date.now,journalRoot=root){
  await privateDir(root);await privateDir(join(root,'input'));
  // A separate private journal root is used only by the operator's synthetic rehearsal.
  const journal=await openVideoJobJournalCandidate(journalRoot,now);
  let busy=false,closed=false;
  async function exclusive<T>(fn:()=>Promise<T>){
    if(closed||busy)deny();busy=true;
    try{return await fn();}finally{busy=false;}
  }
  return Object.freeze({
    submit(){return exclusive(async()=>{
      if(journal.status().state!=='idle')deny();
      const f=await inspectInput(root);
      return journal.submit(f.sha256,f.byteLength);
    });},
    dispatch(q:VideoWorkerRequest){return exclusive(async()=>{
      const claim=journal.claim(q.jobId,q);
      const before=await inspectInput(root);
      if(before.sha256!==claim.request.sha256||before.byteLength!==claim.request.byteLength)deny();
      const raw=await execute(claim.request);
      const receipt=parseVideoWorkerReceipt(raw,claim.request,now());
      const after=await inspectInput(root);
      if(after.sha256!==before.sha256||after.byteLength!==before.byteLength||
         after.dev!==before.dev||after.ino!==before.ino||after.mtime!==before.mtime||after.ctime!==before.ctime)deny();
      return journal.complete(q.jobId,claim.claimToken,receipt);
    });},
    status(){if(closed)deny();return journal.status();},
    close(){if(busy)deny();if(!closed){closed=true;journal.close();}}
  });
}
// Fixed production binding; a future service must enforce the dedicated UID,
// authenticated intake, filesystem quota and independent worker lifecycle.
export function openInstalledVideoControllerCandidate(){
  if(!process.getuid?.()||process.getuid()===65534)deny();
  return openVideoFixedInputControllerCandidate(PRODUCTION_ROOT,q=>requestSystemdVideoDecoderCandidate(q));
}
