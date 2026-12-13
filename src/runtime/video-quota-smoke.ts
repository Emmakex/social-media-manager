// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Synthetic-only capacity/lock rehearsal. Never accepts production root or media.
import { lstat,realpath,mkdir,readdir,open,statfs } from 'node:fs/promises';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { receiveVideoIntakeCandidate,inspectVideoIntakeCandidate } from './video-private-intake.ts';
import { openVideoJobJournalCandidate } from './video-job-journal.ts';
import { planVideoDiscardCandidate,discardVideoRecoveryCandidate } from './video-intake-recovery.ts';
function require(ok:unknown):asserts ok{if(!ok)throw Error('quota rehearsal rejected');}
const [root,lock]=process.argv.slice(2);
const uid=process.getuid?.();
require(process.argv.length===4&&uid&&uid!==65534);
require(/^\/var\/tmp\/smm-vquota-lab\.[A-Za-z0-9]{8}\/volume$/.test(root));
require(lock===join(root,'../broker.lock')&&await realpath(root)===root);
const st=await lstat(root),ls=await lstat(lock);
require(st.isDirectory()&&st.uid===uid&&(st.mode&0o7777)===0o700);
require(ls.isFile()&&ls.uid===uid&&ls.nlink===1&&(ls.mode&0o7777)===0o600);
const duplicate=spawnSync('/usr/bin/flock',['-n','-E','75',lock,'/usr/bin/true'],{timeout:5000});
require(duplicate.status===75);
console.log('VIDEO_QUOTA_CONCURRENT_LOCK_DENIED');
const fs=await statfs(root,{bigint:true});
const capacity=fs.blocks*fs.bsize,available=fs.bavail*fs.bsize;
// Report measured usable capacity, not backing image size.
console.log('VIDEO_QUOTA_FS_CAPACITY_BYTES='+capacity);
console.log('VIDEO_QUOTA_FS_AVAILABLE_BYTES='+available);
if(capacity>192n*1024n*1024n||available<=170n*1024n*1024n)
  throw Error('VIDEO_QUOTA_FILESYSTEM_GEOMETRY_REJECTED');
console.log('VIDEO_QUOTA_FS_HEADROOM_VERIFIED');
require((await readdir(root)).length===0);
await mkdir(join(root,'input'),{mode:0o700});
let now=1000;
const clock=()=>now;
const journal=await openVideoJobJournalCandidate(root);journal.close();
const length=149254193,chunkSize=64*1024;
function* chunks(){
  for(let n=0;n<length;n+=chunkSize){
    const b=Buffer.alloc(Math.min(chunkSize,length-n),0x5a);
    if(n===0){b.writeUInt32BE(16);b.write('ftyp',4);}
    yield b;
  }
}
const h=createHash('sha256');for(const b of chunks())h.update(b);
const sha256=h.digest('hex');
const result=await receiveVideoIntakeCandidate(root,{status:200,
  headers:{'content-type':'video/mp4','content-length':String(length)},
  body:(async function*(){yield* chunks();})()
},{sha256,byteLength:length},async()=>{});
require(result.request.sha256===sha256&&result.request.byteLength===length);
const f=await open(join(root,'input/source.mp4'),'r');
try{
  const hash=createHash('sha256'),b=Buffer.alloc(chunkSize);
  let n=0;while(n<length){
    const r=await f.read(b,0,Math.min(b.length,length-n),n);require(r.bytesRead>0);
    hash.update(b.subarray(0,r.bytesRead));n+=r.bytesRead;
  }
  require((await f.stat()).size===length&&hash.digest('hex')===sha256);
}finally{await f.close();}
require((await inspectVideoIntakeCandidate(root)).state==='occupied');
console.log('VIDEO_QUOTA_FULL_SIZE_DIGEST_OK');
// Synthetic-only clock advance: no worker was dispatched or started.
now=result.request.expiresAt;
const plan=await planVideoDiscardCandidate(root,clock);
require(plan.action==='discard-job'&&plan.fileCount===1);
const discarded=await discardVideoRecoveryCandidate(root,plan.fingerprint,async()=>{},clock);
require(discarded.deleted===1&&(await inspectVideoIntakeCandidate(root)).state==='empty');
console.log('VIDEO_QUOTA_SYNTHETIC_RECOVERY_OK');
// Prove kernel-enforced capacity independently of the TypeScript size limit.
const fill=await open(join(root,'quota-probe.bin'),'wx',0o600);
let limited=false;
try{
  const b=Buffer.alloc(1024*1024,0x6a);
  let offset=0;
  try{
    while(offset<224*1024*1024){
      const r=await fill.write(b,0,b.length,offset);require(r.bytesWritten>0);offset+=r.bytesWritten;
    }
    await fill.sync();
  }catch(e){if((e as NodeJS.ErrnoException).code!=='ENOSPC')throw e;limited=true;}
  require(limited&&offset<224*1024*1024);
}finally{await fill.close();}
console.log('VIDEO_QUOTA_KERNEL_ENOSPC_VERIFIED');
console.log('NO_REAL_VIDEO_TRANSFER');
console.log('NO_PUBLICATION');
