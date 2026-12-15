// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import { createInterface } from 'node:readline/promises';
import { runOriginalVideoPost } from './video-owner-post.ts';
try{
  if(process.argv.length!==2||!process.stdin.isTTY||!process.stdout.isTTY||!process.getuid?.())throw Error();
  const signal=AbortSignal.timeout(620000);
  const r=await runOriginalVideoPost(async review=>{
    console.log(JSON.stringify(review,null,2));
    const rl=createInterface({input:process.stdin,output:process.stdout});
    try{return await rl.question('To publish exactly this public post, type PUBLISH '+review.reviewHash+' : ',{signal});}
    finally{rl.close();}
  },signal);
  console.log(JSON.stringify(r));
  console.log(r.state==='accepted'?'VIDEO_POST_ACCEPTED':'VIDEO_POST_NOT_CONFIRMED_NO_RETRY');
}catch{console.error('VIDEO_POST_STOPPED_CHECK_JOURNAL');process.exitCode=1;}
