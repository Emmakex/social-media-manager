// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ROUTINE_MEDIA_HOST,ROUTINE_MEDIA_UK_HOST } from '../src/runtime/routine-media-policy.ts';
import { videoTargetCandidate,selectVideoAddressCandidate,videoRequestCandidate,checkVideoRawHeadersCandidate,
  retrieveVideoCandidate,VIDEO_TOTAL_MS,VIDEO_IDLE_MS } from '../src/providers/chatgpt-video-download.ts';
const host=ROUTINE_MEDIA_HOST,raw='https://'+host+'/synthetic/video.mp4?fixture=1';
test('exact explicit compiled host and MP4 declaration only',()=>{
  assert.equal(videoTargetCandidate(raw,host,'video/mp4').hostname,host);
  assert.equal(videoTargetCandidate(raw.replace(host,ROUTINE_MEDIA_UK_HOST),ROUTINE_MEDIA_UK_HOST,'video/mp4').hostname,ROUTINE_MEDIA_UK_HOST);
  for(const [url,h,m] of [
    [raw,ROUTINE_MEDIA_UK_HOST,'video/mp4'],[raw,host,'image/png'],
    ['https://example.com/v?fixture=1','example.com','video/mp4'],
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
  const c=new AbortController();c.abort();
  await assert.rejects(retrieveVideoCandidate('/not-used',raw,host,'video/mp4',c.signal),{message:'video retrieval rejected or unavailable'});
});
