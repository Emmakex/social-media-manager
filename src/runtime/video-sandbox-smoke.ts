// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Fixed-input synthetic smoke only. Not a gateway or production worker endpoint.
import { validateStagedVideoCandidate, VideoValidationFailure, probeArgsCandidate, decodeArgsCandidate } from './video-validation-candidate.ts';
import { existsSync,openSync,closeSync,constants as C } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createServer } from 'node:net';

async function verifyNetworkDenied(){
  const server=createServer();
  await new Promise<void>((resolve,reject)=>{
    server.once('error',(e:NodeJS.ErrnoException)=>{
      if(['EAFNOSUPPORT','EPERM','EACCES','EPROTONOSUPPORT'].includes(e.code??''))resolve();
      else reject(Error('network restriction not verified'));
    });
    server.listen(0,'127.0.0.1',()=>{server.close(()=>reject(Error('network restriction not verified')));});
  });
}
// Diagnostic subprocesses are permitted only in this fixed synthetic smoke.
// Never copy native stderr handling into the real-asset worker or gateway.
function syntheticNativeDiagnostics(failedStage:'probe-exec'|'decode-exec'){
  const exe=failedStage==='probe-exec'?'/usr/bin/ffprobe':'/usr/bin/ffmpeg';
  const baseArgs=failedStage==='probe-exec'?probeArgsCandidate():decodeArgsCandidate();
  const fd=openSync('/input/source.mp4',C.O_RDONLY|C.O_NOFOLLOW|C.O_NONBLOCK);
  try{
    function run(label:string,args:string[]){
      const r=spawnSync(exe,args,{
        stdio:['ignore','pipe','pipe',fd],encoding:'utf8',timeout:15000,
        killSignal:'SIGKILL',maxBuffer:65536,env:{PATH:'/usr/bin:/bin',LANG:'C',LC_ALL:'C'},shell:false
      });
      const code=(r.error as NodeJS.ErrnoException|undefined)?.code;
      console.log('VIDEO_DIAG_'+label+'_STATUS='+String(r.status));
      console.log('VIDEO_DIAG_'+label+'_SIGNAL='+String(r.signal));
      console.log('VIDEO_DIAG_'+label+'_SPAWN='+ (typeof code==='string'&&/^[A-Z0-9_]{1,32}$/.test(code)?code:'none'));
      // Only a locally generated fixed two-second fixture is used here.
      // One bounded printable line, never stdout or arbitrary media metadata.
      const stderr=(r.stderr??'').slice(0,1200).replace(/[^\x20-\x7e]/g,' ').trim();
      if(stderr)console.log('VIDEO_DIAG_'+label+'_STDERR='+stderr);
      return r.status===0&&!r.error;
    }
    console.log('VIDEO_DIAG_PROC_FD='+ (existsSync('/proc/self/fd')?'present':'missing'));
    if(!run('VERSION',['-version']))return;
    if(!run('INHERITED_FD',baseArgs)){
      const direct=baseArgs.map(arg=>arg==='/proc/self/fd/3'?'/input/source.mp4':arg);
      run('DIRECT_SYNTHETIC',direct);
    }
  }finally{closeSync(fd);}
}

let stage='arguments';
try{
  const args=process.argv.slice(2);
  if(args.length!==2||!/^[1-9]\d{0,8}$/.test(args[0])||!/^[a-f0-9]{64}$/.test(args[1]) )throw Error('sandbox preflight failed');
  stage='identity';
  if(process.getuid?.()===undefined||process.getuid?.()===0)throw Error('sandbox preflight failed');
  stage='home-hidden';
  if(existsSync('/home/ubuntu'))throw Error('sandbox preflight failed');
  stage='host-config-hidden';
  if(existsSync('/etc/passwd'))throw Error('sandbox preflight failed');
  console.log('VIDEO_SANDBOX_PREFLIGHT_OK');
  stage='network';
  await verifyNetworkDenied();
  console.log('VIDEO_SANDBOX_NETWORK_DENIED');
  stage='native-validation';
  const result=await validateStagedVideoCandidate('/input/source.mp4',Number(args[0]),args[1]);
  stage='fixture-profile';
  if(!result.decoderVerified||result.publicationEnabled||result.sha256!==args[1]||
     result.width!==128||result.height!==192||result.fps!==24||
     Math.abs(result.duration-2)>0.1)throw Error('synthetic validation failed');
  console.log('VIDEO_SANDBOX_NATIVE_DECODE_OK');
  console.log('VIDEO_SANDBOX_SOURCE_DIGEST_OK');
  console.log('NO_PUBLICATION');
}catch(e){
  console.error('VIDEO_SANDBOX_SMOKE_FAILED_AT='+stage);
  if(e instanceof VideoValidationFailure){
    console.error('VIDEO_VALIDATION_FAILED_AT='+e.stage);
    if(e.stage==='probe-exec'||e.stage==='decode-exec'){
      try{syntheticNativeDiagnostics(e.stage);}catch{console.error('VIDEO_DIAG_UNAVAILABLE');}
    }
  }
  console.error('VIDEO_SANDBOX_SMOKE_FAILED');
  process.exitCode=1;
}
