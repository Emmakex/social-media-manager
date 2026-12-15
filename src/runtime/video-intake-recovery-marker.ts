// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Durable conservative intake marker. No media access from status service.
// Only cooperating installed writers under the real shared flock may mutate it.
import { constants as C } from 'node:fs';
import { lstat,realpath,open,unlink } from 'node:fs/promises';
import { join,resolve } from 'node:path';
const NAME='video-intake-pending';
function deny():never{throw Error('video intake recovery required');}
async function privateRoot(root:string){
  const s=await lstat(root);
  if(resolve(root)!==root||await realpath(root)!==root||!s.isDirectory()||s.uid!==process.getuid?.()||(s.mode&0o7777)!==0o700)deny();
}
async function syncRoot(root:string){
  const fd=await open(root,C.O_RDONLY|C.O_DIRECTORY|C.O_NOFOLLOW);
  try{await fd.sync();}finally{await fd.close();}
}
// Existence alone blocks: even malformed, partial or symlink markers do not
// become idle. No need to open the marker, much less the media directory.
export async function videoIntakeRecoveryPendingCandidate(root:string){
  await privateRoot(root);
  try{await lstat(join(root,NAME));return true;}
  catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')return false;throw e;}
}
export async function beginVideoIntakeRecoveryCandidate(root:string){
  await privateRoot(root);
  const path=join(root,NAME);
  const f=await open(path,C.O_WRONLY|C.O_CREAT|C.O_EXCL|C.O_NOFOLLOW,0o600);
  try{await f.sync();await syncRoot(root);}finally{await f.close();}
  const initial=await lstat(path,{bigint:true});
  if(!initial.isFile()||initial.nlink!==1n||initial.uid!==BigInt(process.getuid!())||
     (initial.mode&0o7777n)!==0o600n||initial.size!==0n)deny();
  let finished=false;
  // Trusted caller has verified durable queued receipt and is still holding
  // the writer lock. No generic finally cleanup; any uncertainty retains it.
  async function finish(){
    if(finished)deny();finished=true;
    const s=await lstat(path,{bigint:true});
    if(s.dev!==initial.dev||s.ino!==initial.ino||s.uid!==initial.uid||s.mode!==initial.mode||
       s.nlink!==1n||s.size!==0n||s.ctimeNs!==initial.ctimeNs)deny();
    await unlink(path);await syncRoot(root);
  }
  return Object.freeze({finishAfterQueued:finish,finishAfterRelease:finish});
}
