// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Fixed-input decoder over a systemd-accepted private socket. No listener,
// caller-selected path, credentials, subprocess command or publication authority.
import { type Readable } from 'node:stream';
import { existsSync,createReadStream } from 'node:fs';
import { createServer } from 'node:net';
import { decodeVideoWorkerMessage,parseVideoWorkerRequest,parseVideoWorkerReceipt,encodeVideoWorkerMessage,
  VIDEO_WORKER_MESSAGE_MAX } from './video-worker-contract.ts';
import { validateStagedVideoCandidate } from './video-validation-candidate.ts';
import { pathToFileURL } from 'node:url';

export function readVideoDecoderRequest(input:Readable,now=Date.now,timeoutMs=5000){
  return new Promise<ReturnType<typeof parseVideoWorkerRequest>>((ok,fail)=>{
    let count=0,done=false;const chunks:Buffer[]=[];
    const timer=setTimeout(()=>finish(false),timeoutMs);
    function finish(success:boolean){
      if(done)return;done=true;clearTimeout(timer);
      input.off('data',data);input.off('end',end);input.off('error',error);input.off('close',error);
      if(!success){input.pause();input.destroy();fail(Error('decoder request rejected'));return;}
      try{ok(parseVideoWorkerRequest(decodeVideoWorkerMessage(Buffer.concat(chunks,count)),now()));}
      catch{fail(Error('decoder request rejected'));}
    }
    function data(chunk:unknown){
      if(!(chunk instanceof Uint8Array)||chunk.byteLength>VIDEO_WORKER_MESSAGE_MAX-count){finish(false);return;}
      count+=chunk.byteLength;chunks.push(Buffer.from(chunk));
    }
    function end(){finish(true);}
    function error(){finish(false);}
    input.on('data',data);input.once('end',end);input.once('error',error);input.once('close',error);
  });
}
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
async function run(){
  if(process.argv.length!==2||process.getuid?.()===undefined||process.getuid?.()===0||
     existsSync('/home/ubuntu')||existsSync('/etc/passwd'))throw Error('decoder preflight failed');
  await denyNetwork();
  // Read fd 0 as a read-only stream. Do not let a duplex stdin Socket
  // implicitly shut down the shared accepted socket's write side at EOF.
  const q=await readVideoDecoderRequest(createReadStream('',{fd:0,autoClose:false}));
  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(),Math.max(1,q.expiresAt-Date.now()));
  try{
    const v=await validateStagedVideoCandidate('/input/source.mp4',q.byteLength,q.sha256,controller.signal);
    const r=parseVideoWorkerReceipt({version:1,jobId:q.jobId,sha256:v.sha256,byteLength:v.byteLength,
      decoderVerified:v.decoderVerified,publicationEnabled:v.publicationEnabled,width:v.width,height:v.height,
      duration:v.duration,fps:v.fps,videoCodec:v.videoCodec,audioCodec:v.audioCodec,channels:v.channels,sampleRate:v.sampleRate},q,Date.now());
    await new Promise<void>((ok,fail)=>process.stdout.write(encodeVideoWorkerMessage(r),e=>e?fail(e):ok()));
  }finally{clearTimeout(timer);}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  try{await run();}catch{console.error('VIDEO_DECODER_REJECTED');process.exitCode=1;}
}
