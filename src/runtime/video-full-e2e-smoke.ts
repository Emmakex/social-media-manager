// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Synthetic end-to-end lab only. No production socket, files, or credentials.
import { lstat,realpath,mkdir,readdir,open,statfs } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { receiveVideoIntakeCandidate,inspectVideoIntakeCandidate } from './video-private-intake.ts';
import { openVideoJobJournalCandidate } from './video-job-journal.ts';
import { openVideoFixedInputControllerCandidate } from './video-fixed-input-controller.ts';
import { requestVideoWorkerCandidate } from './video-worker-socket.ts';
import { type VideoWorkerRequest } from './video-worker-contract.ts';
function require(ok:unknown,stage:string):asserts ok{if(!ok)throw Error('VIDEO_E2E_REJECTED:'+stage);}
const [root,sha]=process.argv.slice(2),uid=process.getuid?.();
require(process.argv.length===4&&uid&&uid!==65534,'identity');
require(/^\/var\/tmp\/smm-ve2e-lab\.[A-Za-z0-9]{8}\/volume$/.test(root)&&await realpath(root)===root,'root');
require(/^[a-f0-9]{64}$/.test(sha),'digest');
const lab=join(root,'..'),lock=join(lab,'broker.lock'),socketRoot=join(lab,'socket'),fixture=join(lab,'fixture.mp4');
for(const dir of [root,socketRoot]){
  const st=await lstat(dir);
  require(st.isDirectory()&&st.uid===uid&&(st.mode&0o7777)===0o700&&await realpath(dir)===dir,'private-directory');
}
const s=await lstat(fixture),length=149254193;
require(s.isFile()&&s.nlink===1&&s.uid===0&&(s.mode&0o7777)===0o444&&s.size===length,'fixture');
const ls=await lstat(lock);
require(ls.isFile()&&ls.uid===uid&&ls.nlink===1&&(ls.mode&0o7777)===0o600,'lock');
require(spawnSync('/usr/bin/flock',['-n','-E','75',lock,'/usr/bin/true'],{timeout:5000}).status===75,'exclusive');
const fs=await statfs(root,{bigint:true});
require(fs.blocks*fs.bsize<=192n*1024n*1024n&&fs.bavail*fs.bsize>170n*1024n*1024n,'capacity');
require((await readdir(root)).length===0,'fresh-volume');
await mkdir(join(root,'input'),{mode:0o700});
const j=await openVideoJobJournalCandidate(root);j.close();
const r=await receiveVideoIntakeCandidate(root,{status:200,headers:{'content-type':'video/mp4','content-length':String(length)},
  body:createReadStream(fixture,{highWaterMark:64*1024})},{sha256:sha,byteLength:length},async()=>{});
require(r.request.sha256===sha&&r.request.byteLength===length,'intake');
console.log('VIDEO_E2E_FULL_SIZE_INTAKE_OK');
let calls=0;
const execute=async(q:VideoWorkerRequest)=>{calls++;return requestVideoWorkerCandidate(socketRoot,q);};
const controller=await openVideoFixedInputControllerCandidate(root,execute);
try{
  const result=await controller.dispatch(r.request);
  require(result.sha256===sha&&result.byteLength===length&&result.width===1080&&result.height===1920&&
    result.fps===24&&Math.abs(result.duration-243)<0.1&&result.channels===2&&result.sampleRate===48000&&
    result.decoderVerified&&!result.publicationEnabled,'native-receipt');
  console.log('VIDEO_E2E_NATIVE_DECODE_OK');
  let denied=false;try{await controller.dispatch(r.request);}catch{denied=true;}
  require(denied&&calls===1,'duplicate');
  console.log('VIDEO_E2E_DUPLICATE_DENIED');
}finally{controller.close();}
const reopened=await openVideoJobJournalCandidate(root,Date.now,true);
try{
  const s=reopened.status();
  require(s.state==='validated'&&s.jobId===r.request.jobId&&s.receipt?.sha256===sha,'durability');
}finally{reopened.close();}
require((await inspectVideoIntakeCandidate(root)).state==='occupied','retained');
const f=await open(join(root,'input/source.mp4'),'r');
try{
  const h=createHash('sha256'),b=Buffer.alloc(64*1024);let off=0;
  while(off<length){const x=await f.read(b,0,Math.min(b.length,length-off),off);require(x.bytesRead>0,'rehash');h.update(b.subarray(0,x.bytesRead));off+=x.bytesRead;}
  require(h.digest('hex')===sha&&(await f.stat()).size===length,'rehash');
}finally{await f.close();}
console.log('VIDEO_E2E_DURABLE_RECEIPT_OK');
console.log('VIDEO_E2E_ORIGINAL_DIGEST_OK');
