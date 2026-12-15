// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Disposable synthetic fixture only; no access to production broker or provider.
import { createHash } from 'node:crypto';
import { lstat,realpath,writeFile,chmod } from 'node:fs/promises';
import { createConnection } from 'node:net';
import { openVideoJobJournalCandidate } from './video-job-journal.ts';
import { readValidatedVideoPreviewRangeCandidate } from './video-validated-ranges.ts';
import { createVideoSocketInputCandidate } from './video-socket-input.ts';
import { serveVideoPreviewCandidate,writePreviewReplyCandidate,exchangeVideoPreviewCandidate } from './video-preview-transport-candidate.ts';
import assert from 'node:assert/strict';
const [mode,lab]=process.argv.slice(2);
if(process.argv.length!==4||!/^\/run\/smm-vpreview-lab\.[A-Za-z0-9]{8}$/.test(lab??'')||await realpath(lab)!==lab||
  !process.getuid?.()||process.getuid()===65534)throw Error('invalid lab');
const st=await lstat(lab);
if(st.uid!==0||!st.isDirectory()||(st.mode&0o7777)!==0o711)throw Error('invalid lab root');
const root=lab+'/state',path=root+'/input/source.mp4';
const bytes=Buffer.alloc(4*1024*1024+100);
for(let i=0;i<bytes.length;i+=65536)bytes.fill(Math.floor(i/65536)%251,i,Math.min(i+65536,bytes.length));
const d={sha256:createHash('sha256').update(bytes).digest('hex'),byteLength:bytes.length};
if(mode==='init'){
  await writeFile(path,bytes,{flag:'wx',mode:0o600});await chmod(path,0o444);
  const j=await openVideoJobJournalCandidate(root);
  try{
    const q=j.submit(d.sha256,d.byteLength),c=j.claim(q.jobId);
    j.complete(q.jobId,c.claimToken,{version:1,jobId:q.jobId,...d,decoderVerified:true,publicationEnabled:false,
      width:1080,height:1920,duration:1,fps:24,videoCodec:'h264',audioCodec:'aac',channels:2,sampleRate:48000});
  }finally{j.close();}
  console.log('VIDEO_PREVIEW_LAB_FIXTURE_READY');
}else if(mode==='serve'){
  const signal=AbortSignal.timeout(12000);
  const input=createVideoSocketInputCandidate(signal).input;input.on('error',()=>{});
  try{
    const reply=await serveVideoPreviewCandidate(input,(descriptor,first,last,s)=>
      readValidatedVideoPreviewRangeCandidate(root,descriptor,first,last,Date.now,s),signal);
    await writePreviewReplyCandidate(reply,signal);
  }finally{input.destroy();}
}else if(mode==='client'){
  const get=(descriptor:typeof d,first:number,last:number)=>exchangeVideoPreviewCandidate(
    createConnection({path:lab+'/peer.sock',allowHalfOpen:true}),descriptor,first,last,AbortSignal.timeout(12000));
  const result=await get(d,50,4*1024*1024+49);
  assert.deepEqual(result,bytes.subarray(50,4*1024*1024+50));
  console.log('VIDEO_PREVIEW_CROSS_UID_4MIB_OK');
}else if(mode==='wrong-digest'){
  await assert.rejects(exchangeVideoPreviewCandidate(createConnection({path:lab+'/peer.sock',allowHalfOpen:true}),
    {...d,sha256:'f'.repeat(64)},0,15,AbortSignal.timeout(12000)));
  console.log('VIDEO_PREVIEW_WRONG_DIGEST_DENIED');
}else throw Error('unknown lab operation');
