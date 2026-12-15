// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Offline recovery planner. Only an independently stopped, exclusively controlled
// broker may use this code. No automatic cleanup, MCP registration or provider I/O.
import { constants as C } from 'node:fs';
import { lstat,realpath,readdir,open,unlink } from 'node:fs/promises';
import { join,resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { VIDEO_STAGE_MAX_BYTES } from '../providers/chatgpt-video-stage.ts';
import { openVideoJobJournalCandidate } from './video-job-journal.ts';
function deny():never{throw Error('video recovery rejected or unavailable');}
type Entry=Readonly<{name:'.incoming.mp4'|'source.mp4';dev:string;ino:string;size:string;mode:string;links:string;uid:string;mtime:string;ctime:string}>;
async function privateDir(path:string){
  const s=await lstat(path);
  if(resolve(path)!==path||await realpath(path)!==path||!s.isDirectory()||
    s.uid!==process.getuid?.()||(s.mode&0o7777)!==0o700)deny();
}
async function entry(input:string,name:Entry['name']):Promise<Entry>{
  const s=await lstat(join(input,name),{bigint:true});
  if(!s.isFile()||s.uid!==BigInt(process.getuid!())||s.size<0n||s.size>BigInt(VIDEO_STAGE_MAX_BYTES)||
     ![1n,2n].includes(s.nlink)||![0o600n,0o444n].includes(s.mode&0o7777n)||
     (name==='source.mp4'&&(s.mode&0o7777n)!==0o444n))deny();
  return Object.freeze({name,dev:String(s.dev),ino:String(s.ino),size:String(s.size),mode:String(s.mode),
    links:String(s.nlink),uid:String(s.uid),mtime:String(s.mtimeNs),ctime:String(s.ctimeNs)});
}
async function entries(input:string){
  const names=(await readdir(input)).sort();
  if(names.some(n=>n!=='.incoming.mp4'&&n!=='source.mp4'))deny();
  const out=await Promise.all(names.map(n=>entry(input,n as Entry['name'])));
  if(out.length===2){
    // Only the known interrupted promotion (two names for the same inode).
    if(out[0].dev!==out[1].dev||out[0].ino!==out[1].ino||out.some(e=>e.links!=='2'||e.mode!==out[0].mode))deny();
  }else if(out.some(e=>e.links!=='1'))deny();
  return out;
}
async function syncDir(path:string){
  const fd=await open(path,C.O_RDONLY|C.O_DIRECTORY|C.O_NOFOLLOW);
  try{await fd.sync();}finally{await fd.close();}
}
type Journal=Awaited<ReturnType<typeof openVideoJobJournalCandidate>>;
async function snapshot(input:string,j:Journal){
  const s=j.status(),files=await entries(input);
  if(s.state==='idle'&&files.length===0)deny();
  if((s.state==='queued'||s.state==='claimed')&&!s.expired)deny();
  // Only interrupted intake or expired/terminal jobs may be discarded, never
  // a live job. For a journaled file enforce the intended byte count.
  if(s.state!=='idle'&&files.some(f=>f.name==='source.mp4'&&Number(f.size)!==s.byteLength))deny();
  if(s.state!=='idle'&&files.some(f=>f.name==='.incoming.mp4'))deny();
  const action=s.state==='idle'?'discard-orphan':'discard-job';
  const binding=s.state==='idle'?{state:s.state}:{state:s.state,jobId:s.jobId,sha256:s.sha256,
    byteLength:s.byteLength,expiresAt:s.expiresAt,expired:s.expired};
  const fingerprint=createHash('sha256').update(JSON.stringify({binding,files})).digest('hex');
  return {s,files,action,fingerprint};
}
type Plan=Readonly<{action:string;fingerprint:string;fileCount:number;publicationEnabled:false}>;
export async function planVideoDiscardCandidate(root:string,now=Date.now):Promise<Plan>{
  const input=join(root,'input');
  await privateDir(root);await privateDir(input);
  const j=await openVideoJobJournalCandidate(root,now,true);
  try{
    const p=await snapshot(input,j);
    return Object.freeze({action:p.action,fingerprint:p.fingerprint,fileCount:p.files.length,publicationEnabled:false});
  }finally{j.close();}
}
// The caller must enforce an external exclusive maintenance lock, stop all
// writers/decoders and independently verify termination. A callback by itself
// is not that proof. This function is not yet a production operator endpoint.
export async function discardVideoRecoveryCandidate(root:string,fingerprint:string,
  assertQuiescent:()=>Promise<void>,now=Date.now){
  if(typeof fingerprint!=='string'||!/^[a-f0-9]{64}$/.test(fingerprint))deny();
  const input=join(root,'input');
  await assertQuiescent();
  await privateDir(root);await privateDir(input);
  const j=await openVideoJobJournalCandidate(root,now);
  try{
    const p=await snapshot(input,j);
    if(p.fingerprint!==fingerprint)deny();
    await assertQuiescent();
    if((await snapshot(input,j)).fingerprint!==fingerprint)deny();
    // Mark an expired job terminal first; a crash leaves a recoverable failed row.
    if(p.s.state==='queued'||p.s.state==='claimed')j.recoverAfterWorkerStopped(p.s.jobId);
    for(const f of p.files){
      await assertQuiescent();
      const current=await entry(input,f.name);
      // Unlinking the other name changes link count/ctime for the same inode.
      // Compare all other fields, and permit exactly that known transition.
      const priorRemoved=p.files.length===2&&f.name==='source.mp4';
      const comparable=(x:Entry)=>JSON.stringify({...x,links:'',ctime:''});
      if(comparable(current)!==comparable(f)||
        (priorRemoved?current.links!=='1':current.links!==f.links||current.ctime!==f.ctime))deny();
      await unlink(join(input,f.name));
      await syncDir(input);
    }
    await assertQuiescent();
    if((await readdir(input)).length!==0)deny();
    const s=j.status();
    if(p.s.state!=='idle'){
      if(s.state==='idle'||s.jobId!==p.s.jobId||(s.state!=='failed'&&s.state!=='validated'))deny();
      j.releaseAfterDeletion(s.jobId);
    }else if(s.state!=='idle')deny();
    if(j.status().state!=='idle')deny();
    return Object.freeze({state:'empty' as const,deleted:p.files.length,publicationEnabled:false as const});
  }catch{deny();}finally{j.close();}
}
