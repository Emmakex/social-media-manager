// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Local review and explicitly confirmed asset-only upload. Never publishes.
import { createInterface } from 'node:readline/promises';
import { stdin,stdout } from 'node:process';
import { prepareOwnerVideoUploadCandidate,runOwnerVideoUploadCandidate } from './video-owner-upload.ts';
const sha256='cfea793ef51a216cc2e18ece0b63c63a5fa7e76acff6616f240fff2df2bb3e08';
const byteLength=149254193;
async function main(){
  const [mode,sourceRoot]=process.argv.slice(2);
  if(process.argv.length!==4||!['review-only','upload-once'].includes(mode)||!process.getuid?.()||process.getuid()===65534)throw Error();
  const input={ownerRoot:'/home/ubuntu',sourceRoot,sha256,byteLength,expiresAt:Date.now()+840000};
  const review=await prepareOwnerVideoUploadCandidate(input);
  console.log(JSON.stringify(review));
  if(mode==='review-only'){console.log('VIDEO_UPLOAD_REVIEW_ONLY_NO_NETWORK');return;}
  if(!stdin.isTTY||!stdout.isTTY)throw Error();
  const rl=createInterface({input:stdin,output:stdout});
  let answer:string;
  try{answer=await rl.question('To authorize only the original video upload, type UPLOAD '+review.reviewHash+' : ');}
  finally{rl.close();}
  if(answer!=='UPLOAD '+review.reviewHash)throw Error();
  const controller=new AbortController();
  const cancel=()=>controller.abort();
  process.once('SIGINT',cancel);process.once('SIGTERM',cancel);
  const timer=setTimeout(cancel,Math.max(1,input.expiresAt-Date.now()));
  try{
    const r=await runOwnerVideoUploadCandidate(input,review.reviewHash,controller.signal);
    console.log(JSON.stringify(r));
    console.log('VIDEO_ASSET_UPLOAD_SEQUENCE_COMPLETE_NO_PUBLICATION');
  }finally{clearTimeout(timer);process.off('SIGINT',cancel);process.off('SIGTERM',cancel);}
}
try{await main();}catch{console.error('VIDEO_OWNER_UPLOAD_STOPPED_CHECK_JOURNAL');process.exitCode=1;}
