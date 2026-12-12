// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Fixed-input synthetic smoke only. Not a gateway or production worker endpoint.
import { validateStagedVideoCandidate, VideoValidationFailure } from './video-validation-candidate.ts';
import { existsSync } from 'node:fs';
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
  if(e instanceof VideoValidationFailure)console.error('VIDEO_VALIDATION_FAILED_AT='+e.stage);
  console.error('VIDEO_SANDBOX_SMOKE_FAILED');
  process.exitCode=1;
}
