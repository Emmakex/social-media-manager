// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Operator-only synthetic provisioning check. No real attachment or provider.
import { createVideoWorkerRequest } from './video-worker-contract.ts';
import { requestSystemdVideoDecoderCandidate } from './video-worker-socket.ts';
try{
  const [length,sha]=process.argv.slice(2);
  if(process.argv.length!==4||!length||!/^[1-9]\d{0,8}$/.test(length)||
    !sha||!/^[a-f0-9]{64}$/.test(sha)||!process.getuid?.()||process.getuid()===65534)throw Error('invalid rehearsal');
  const q=createVideoWorkerRequest(sha,Number(length),Date.now());
  const r=await requestSystemdVideoDecoderCandidate(q);
  if(r.width!==128||r.height!==192||r.fps!==24||Math.abs(r.duration-2)>0.1||
    r.sha256!==sha||r.publicationEnabled)throw Error('fixture mismatch');
  console.log('VIDEO_DEDICATED_UID_DECODE_OK');
}catch{console.error('VIDEO_DEDICATED_UID_SMOKE_FAILED');process.exitCode=1;}
