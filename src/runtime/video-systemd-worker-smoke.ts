// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Fixed-input one-shot worker entrypoint for the synthetic systemd rehearsal.
// No socket listener, arbitrary path, credentials or provider operations.
import { existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { decodeVideoWorkerMessage,parseVideoWorkerRequest,parseVideoWorkerReceipt,encodeVideoWorkerMessage } from './video-worker-contract.ts';
import { validateStagedVideoCandidate } from './video-validation-candidate.ts';
async function denyNetwork(){
  await new Promise<void>((ok,fail)=>{
    const s=createServer();
    s.once('error',(e:NodeJS.ErrnoException)=>{
      if(['EAFNOSUPPORT','EPERM','EACCES','EPROTONOSUPPORT'].includes(e.code??''))ok();
      else fail(Error('network check failed'));
    });
    s.listen(0,'127.0.0.1',()=>s.close(()=>fail(Error('network check failed'))));
  });
}
try{
  if(process.argv.length!==3||process.getuid?.()===undefined||process.getuid?.()===0||
     existsSync('/home/ubuntu')||existsSync('/etc/passwd'))throw Error('preflight failed');
  const q=parseVideoWorkerRequest(decodeVideoWorkerMessage(Buffer.from(process.argv[2],'utf8')),Date.now());
  await denyNetwork();
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),Math.max(1,q.expiresAt-Date.now()));
  try{
    const v=await validateStagedVideoCandidate('/input/source.mp4',q.byteLength,q.sha256,controller.signal);
    if(v.width!==128||v.height!==192||v.fps!==24||Math.abs(v.duration-2)>0.1)throw Error('not synthetic fixture');
    const r=parseVideoWorkerReceipt({version:1,jobId:q.jobId,sha256:v.sha256,byteLength:v.byteLength,
      decoderVerified:v.decoderVerified,publicationEnabled:v.publicationEnabled,width:v.width,height:v.height,
      duration:v.duration,fps:v.fps,videoCodec:v.videoCodec,audioCodec:v.audioCodec,channels:v.channels,sampleRate:v.sampleRate},q,Date.now());
    process.stdout.write(encodeVideoWorkerMessage(r));
  }finally{clearTimeout(timer);}
}catch{console.error('VIDEO_SYSTEMD_WORKER_REJECTED');process.exitCode=1;}
