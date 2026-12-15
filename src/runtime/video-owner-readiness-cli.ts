// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import { probeOriginalVideo } from './video-owner-readiness.ts';
try{
  if(process.argv.length!==2||!process.getuid?.())throw Error();
  const r=await probeOriginalVideo();console.log(JSON.stringify(r));
  console.log('VIDEO_READINESS_READ_ONLY_NO_PUBLICATION');
}catch{console.error('VIDEO_READINESS_CHECK_STOPPED');process.exitCode=1;}
