// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ROUTINE_MEDIA_HOST,ROUTINE_MEDIA_UK_HOST,ROUTINE_IMAGE_CONTENT_HOST } from '../src/runtime/routine-media-policy.ts';
import { videoTargetCandidate,selectVideoAddressCandidate,videoRequestCandidate,checkVideoRawHeadersCandidate,
  retrieveVideoCandidate,VIDEO_TOTAL_MS,VIDEO_IDLE_MS } from '../src/providers/chatgpt-video-download.ts';
const host=ROUTINE_MEDIA_HOST,raw='https://'+host+'/synthetic/video.mp4?fixture=1';
test('exact explicit compiled host and MP4 declaration only',()=>{
  assert.equal(videoTargetCandidate(raw,host,'video/mp4').hostname,host);
  assert.equal(videoTargetCandidate(raw.replace(host,ROUTINE_MEDIA_UK_HOST),ROUTINE_MEDIA_UK_HOST,'video/mp4').hostname,ROUTINE_MEDIA_UK_HOST);
  for(const [url,h,m] of [
    [raw,ROUTINE_MEDIA_UK_HOST,'video/mp4'],[raw,host,'image/png'],
    ['https://example.com/v?fixture=1','example.com','video/mp4'],
    [raw.replace(host,ROUTINE_IMAGE_CONTENT_HOST),ROUTINE_IMAGE_CONTENT_HOST,'video/mp4'],
    [raw.replace('https:','http:'),host,'video/mp4'],
    [raw.replace(host,host+':444'),host,'video/mp4'],
    [raw.replace(host,'user@'+host),host,'video/mp4'],
    [raw+'#fragment',host,'video/mp4'],[raw.split('?')[0],host,'video/mp4']
  ])assert.throws(()=>videoTargetCandidate(url,h,m));
});
test('all DNS answers must be public IPv4; a single numeric address is pinned',()=>{
  assert.equal(selectVideoAddressCandidate(['8.8.8.8','1.1.1.1']),'8.8.8.8');
  for(const a of [[],['8.8.8.8','127.0.0.1'],['169.254.169.254'],['10.1.2.3'],['::1'],['192.0.2.1'],['100.64.0.1'],Array(33).fill('8.8.8.8')])
    assert.throws(()=>selectVideoAddressCandidate(a));
});
test('request candidate pins DNS, preserves TLS identity and never attaches auth or proxy',()=>{
  const signal=new AbortController().signal;
  const r=videoRequestCandidate(raw,host,'video/mp4',['8.8.8.8'],signal);
  assert.equal(r.hostname,'8.8.8.8');assert.equal(r.servername,host);assert.equal(r.rejectUnauthorized,true);
  assert.equal(r.agent,false);assert.equal(r.method,'GET');assert.equal(r.port,443);
  assert.equal(r.path,'/synthetic/video.mp4?fixture=1');assert.equal(r.signal,signal);
  assert.equal(typeof r.checkServerIdentity,'function');
  assert.deepEqual(r.headers,{host,accept:'video/mp4','accept-encoding':'identity'});
  assert.equal(VIDEO_TOTAL_MS,120000);assert.equal(VIDEO_IDLE_MS,10000);
});
test('raw response header boundary rejects duplicates, missing length and transfer encoding',()=>{
  const ok=['Content-Type','video/mp4','Content-Length','20'];
  checkVideoRawHeadersCandidate(ok);
  for(const bad of [
    [...ok,'content-type','video/mp4'],[...ok,'CONTENT-LENGTH','20'],
    [...ok,'Transfer-Encoding','chunked'],['Content-Type','video/mp4'],
    ['Content-Length','20'],[...ok,'Content-Encoding','identity','content-encoding','identity'],
    [...ok,'Content-Range','x','content-range','x'],[...ok,'odd']
  ])assert.throws(()=>checkVideoRawHeadersCandidate(bad));
});
test('invalid target and pre-aborted request fail closed before DNS; no network fixture',async()=>{
  await assert.rejects(retrieveVideoCandidate('/not-used','https://example.com/v?q=1','example.com','video/mp4'),{message:'video retrieval rejected or unavailable'});
  await assert.rejects(retrieveVideoCandidate('/not-used',raw.replace(host,ROUTINE_IMAGE_CONTENT_HOST),ROUTINE_IMAGE_CONTENT_HOST,'video/mp4'),{message:'video retrieval rejected or unavailable'});
  const c=new AbortController();c.abort();
  await assert.rejects(retrieveVideoCandidate('/not-used',raw,host,'video/mp4',c.signal),{message:'video retrieval rejected or unavailable'});
});

import { createHash } from 'node:crypto';
import { mkdtemp,realpath,mkdir,readFile,rm,readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { forwardVideoReplyCandidate,checkVideoForwardHeadersCandidate } from '../src/providers/chatgpt-video-download.ts';
import { openVideoJobJournalCandidate } from '../src/runtime/video-job-journal.ts';
import { startVideoIntakeSocketCandidate,sendVideoIntakeSocketCandidate } from '../src/runtime/video-intake-socket.ts';
const bytes=Buffer.alloc(149000,7);bytes.writeUInt32BE(16);bytes.write('ftyp',4);
const approved={sha256:createHash('sha256').update(bytes).digest('hex'),byteLength:bytes.length};
const yes=async()=>{};
const headers={'content-type':'video/mp4','content-length':String(bytes.length)};
const body=async function* (b:Buffer){yield b.subarray(0,7);yield b.subarray(7);};
test('forwarding rejects different length, media type, ranges and encoding before socket',()=>{
  const r={status:200,headers};
  checkVideoForwardHeadersCandidate(r,approved);
  for(const h of [{...headers,'content-length':'16'},{...headers,'content-type':'image/png'},
    {...headers,'content-range':'bytes 0-149000/149001'},{...headers,'transfer-encoding':'chunked'},
    {...headers,'content-encoding':'gzip'}])assert.throws(()=>checkVideoForwardHeadersCandidate({status:200,headers:h},approved));
  assert.throws(()=>checkVideoForwardHeadersCandidate({status:206,headers},approved));
});
async function fixture(fn:(root:string,socket:string)=>Promise<void>){
  const root=await mkdtemp(join(await realpath(tmpdir()),'smm-vforward-'));
  const socket=join(root,'socket');
  try{await mkdir(socket,{mode:0o700});await mkdir(join(root,'input'),{mode:0o700});
    const j=await openVideoJobJournalCandidate(root);j.close();await fn(root,socket);}
  finally{await rm(root,{recursive:true,force:true});}
}
test('direct response forwarding preserves original bytes over actual Unix socket, no gateway file',async()=>{
  await fixture(async(root,socket)=>{
    const s=await startVideoIntakeSocketCandidate(socket,root,approved,yes,yes);
    try{
      const r=await forwardVideoReplyCandidate({status:200,headers,body:body(bytes),complete:()=>true},
        approved,yes,(a,b,signal)=>sendVideoIntakeSocketCandidate(socket,a,b,signal));
      assert.equal(r.state,'queued');
      assert.deepEqual(await readFile(join(root,'input/source.mp4')),bytes);
      assert.deepEqual((await readdir(root)).sort(),['input','socket','video-jobs.sqlite']);
    }finally{await s.close();}
  });
});
test('digest mismatch and incomplete response never produce successful EOF or queue',async()=>{
  for(const [b,complete] of [[Buffer.from(bytes),false],[Buffer.alloc(bytes.length,9),true]] as const){
    await fixture(async(root,socket)=>{
      const s=await startVideoIntakeSocketCandidate(socket,root,approved,yes,yes);
      try{
        await assert.rejects(forwardVideoReplyCandidate({status:200,headers,body:body(b),complete:()=>complete},
          approved,yes,(a,stream,signal)=>sendVideoIntakeSocketCandidate(socket,a,stream,signal)));
        await s.close();
        const j=await openVideoJobJournalCandidate(root,Date.now,true);
        try{assert.equal(j.status().state,'idle');}finally{j.close();}
      }finally{await s.close();}
    });
  }
});

test('full-size streamed forward across real Unix socket with bounded synthetic chunks',async()=>{
  await fixture(async(root,socket)=>{
    const byteLength=149254193,chunkSize=16384;
    const block=Buffer.alloc(chunkSize,7),first=Buffer.from(block);
    first.writeUInt32BE(16);first.write('ftyp',4);
    async function* fullBody(){
      yield first;
      for(let pos=first.length;pos<byteLength;pos+=chunkSize)
        yield block.subarray(0,Math.min(chunkSize,byteLength-pos));
    }
    const hash=createHash('sha256');
    for await(const b of fullBody())hash.update(b);
    const identity={sha256:hash.digest('hex'),byteLength};
    let senderChecks=0,receiverChecks=0;
    const s=await startVideoIntakeSocketCandidate(socket,root,identity,async()=>{receiverChecks++;},yes);
    try{
      const r=await forwardVideoReplyCandidate({status:200,headers:{'content-type':'video/mp4',
        'content-length':String(byteLength)},body:fullBody(),complete:()=>true},
        identity,async()=>{senderChecks++;},(a,b,signal)=>sendVideoIntakeSocketCandidate(socket,a,b,signal));
      assert.equal(r.state,'queued');
      const j=await openVideoJobJournalCandidate(root,Date.now,true);
      try{
        const st=j.status();assert.equal(st.state,'queued');
        if(st.state!=='queued')throw Error('missing queue');
        assert.equal(st.byteLength,byteLength);assert.equal(st.sha256,identity.sha256);
      }finally{j.close();}
      assert.ok(senderChecks>9000);assert.ok(receiverChecks>2000);
      assert.deepEqual((await readdir(root)).sort(),['input','socket','video-jobs.sqlite']);
    }finally{await s.close();}
  });
});
