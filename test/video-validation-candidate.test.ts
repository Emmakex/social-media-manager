// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp,readFile,rm,symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { validateVideoProbeCandidate,validateStagedVideoCandidate,probeArgsCandidate,decodeArgsCandidate,VideoValidationFailure } from '../src/runtime/video-validation-candidate.ts';
const size=150_000_000;
const fixture=()=>({format:{format_name:'mov,mp4,m4a,3gp,3g2,mj2',nb_streams:2,size:String(size),duration:'243.000000'},
  streams:[{index:0,codec_type:'video',codec_name:'h264',width:1080,height:1920,avg_frame_rate:'24/1',duration:'243.000000',disposition:{attached_pic:0}},
    {index:1,codec_type:'audio',codec_name:'aac',channels:2,sample_rate:'48000',duration:'243.000000',disposition:{attached_pic:0}}]});
test('probe accepts the intended full-length vertical video profile',()=>{
  const result=validateVideoProbeCandidate(fixture(),size);
  assert.equal(result.duration,243);assert.equal(result.width,1080);assert.equal(result.height,1920);
  assert.equal(result.fps,24);assert.equal(result.audioCodec,'aac');assert.equal(result.byteLength,size);
});
test('probe rejects unsupported streams, sizes, resolution, rate and duration mismatch',()=>{
  const edits:Array<(x:ReturnType<typeof fixture>)=>void>=[
    x=>{x.format.nb_streams=3;},x=>{x.format.size='1';},x=>{x.format.duration='301';},
    x=>{x.streams[0].codec_name='hevc';},x=>{x.streams[0].width=3840;},x=>{x.streams[0].avg_frame_rate='100/1';},
    x=>{x.streams[0].disposition.attached_pic=1;},x=>{x.streams[1].duration='240';},
    x=>{x.streams[1].index=0;},x=>{x.streams[1].sample_rate='96000';}
  ];
  for(const edit of edits){const x=fixture();edit(x);assert.throws(()=>validateVideoProbeCandidate(x,size));}
  assert.throws(()=>validateVideoProbeCandidate(fixture(),size-1));
});
test('native arguments prohibit network protocols and external data references, decode to null',()=>{
  for(const args of [probeArgsCandidate(),decodeArgsCandidate()]){
    assert.equal(args[args.indexOf('-protocol_whitelist')+1],'file,pipe');
    assert.equal(args[args.indexOf('-enable_drefs')+1],'0');
    assert.equal(args[args.indexOf('-use_absolute_path')+1],'0');
    assert.equal(args[args.indexOf('-i')+1],'/proc/self/fd/3');
  }
  assert.deepEqual(decodeArgsCandidate().slice(-3),['-f','null','-']);
});
const nativeAvailable=process.platform==='linux'&&['/usr/bin/ffmpeg','/usr/bin/ffprobe'].every(p=>spawnSync(p,['-version'],{stdio:'ignore'}).status===0);
test('native synthetic MP4 full decode preserves exact source digest', {skip:!nativeAvailable,timeout:30000},async()=>{
  const root=await mkdtemp(join(tmpdir(),'smm-video-native-')),path=join(root,'source.mp4');
  try{
    const generated=spawnSync('/usr/bin/ffmpeg',['-nostdin','-v','error','-f','lavfi','-i','color=c=black:s=128x192:r=24',
      '-f','lavfi','-i','sine=frequency=440:sample_rate=48000','-t','2','-c:v','libx264','-threads','2','-pix_fmt','yuv420p',
      '-c:a','aac','-ac','2','-movflags','+faststart',path],{stdio:'ignore',timeout:15000});
    assert.equal(generated.status,0);
    const original=await readFile(path),sha=createHash('sha256').update(original).digest('hex');
    const result=await validateStagedVideoCandidate(path,original.length,sha);
    assert.equal(result.decoderVerified,true);assert.equal(result.publicationEnabled,false);assert.equal(result.sha256,sha);
    assert.deepEqual(await readFile(path),original);
    await assert.rejects(validateStagedVideoCandidate(path,original.length,'0'.repeat(64)),(e:unknown)=>e instanceof VideoValidationFailure&&e.stage==='initial-digest');
    const alias=join(root,'alias.mp4');await symlink(path,alias);
    await assert.rejects(validateStagedVideoCandidate(alias,original.length,sha),(e:unknown)=>e instanceof VideoValidationFailure&&e.stage==='open');
    const c=new AbortController();c.abort();
    await assert.rejects(validateStagedVideoCandidate(path,original.length,sha,c.signal));
  }finally{await rm(root,{recursive:true,force:true});}
});

test('redacted stage diagnostics reject invalid arguments before native execution',async()=>{
  await assert.rejects(validateStagedVideoCandidate('/not-used',0,'0'.repeat(64)),(e:unknown)=>
    e instanceof VideoValidationFailure&&e.stage==='arguments'&&e.message==='video validation rejected or unavailable');
});
