// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { createHash } from 'node:crypto';
import { parseInstalledVideoMountCandidate,verifyVideoCapacityCandidate } from '../src/runtime/video-installed-storage.ts';
import { encodeVideoIntakeHeaderCandidate,readVideoIntakeFrameCandidate,parseVideoIntakeHeaderCandidate } from '../src/runtime/video-intake-frame.ts';
const mount='71 32 7:4 / /var/lib/smm-video-broker/input rw,nosuid,nodev,noexec,relatime - ext4 /dev/loop4 rw\n';
test('installed mount guard accepts only exact ext4 loop root and restrictive options',()=>{
  assert.deepEqual(parseInstalledVideoMountCandidate(mount),{id:'71',device:'7:4',source:'/dev/loop4'});
  for(const raw of ['',mount+mount,mount.replace('noexec,',''),mount.replace('ext4','tmpfs'),mount.replace('7:4','8:4'),mount.replace(' / /var',' /other /var'),mount.replace('rw,nosuid','ro,nosuid')])
    assert.throws(()=>parseInstalledVideoMountCandidate(raw));
  verifyVideoCapacityCandidate(46986n,4096n);
  assert.throws(()=>verifyVideoCapacityCandidate(50000n,4096n));
  assert.throws(()=>verifyVideoCapacityCandidate(40000n,4096n));
});
const bytes=Buffer.alloc(149000,7);
const header=parseVideoIntakeHeaderCandidate({version:1,operation:'receive',sha256:createHash('sha256').update(bytes).digest('hex'),byteLength:bytes.length});
const wire=encodeVideoIntakeHeaderCandidate(header);
test('fragmented prefix and body decode exactly once with bounded chunks',async()=>{
  const stream=Readable.from([wire.subarray(0,2),wire.subarray(2,7),Buffer.concat([wire.subarray(7),bytes])]);
  const r=await readVideoIntakeFrameCandidate(stream);
  assert.deepEqual(r.header,header);
  const h=createHash('sha256');let n=0;
  for await(const b of r.body){assert.ok(b.length<=65536);h.update(b);n+=b.length;}
  assert.equal(n,bytes.length);assert.equal(h.digest('hex'),header.sha256);
});
test('reject truncated, excess and invalid frames before accepting a complete body',async()=>{
  for(const b of [bytes.subarray(0,bytes.length-1),Buffer.concat([bytes,Buffer.from('x')])]){
    const r=await readVideoIntakeFrameCandidate(Readable.from([wire,b]));
    await assert.rejects(async()=>{for await(const _ of r.body){}});
  }
  await assert.rejects(readVideoIntakeFrameCandidate(Readable.from([Buffer.from([0,0,255,255])])));
  await assert.rejects(readVideoIntakeFrameCandidate(Readable.from([wire.subarray(0,6)])));
  assert.throws(()=>parseVideoIntakeHeaderCandidate({...header,url:'https://example.invalid'}));
  assert.throws(()=>parseVideoIntakeHeaderCandidate({...header,byteLength:160*1024*1024+1}));
  assert.throws(()=>parseVideoIntakeHeaderCandidate({...header,sha256:'f'}));
});

import { mkdtemp,realpath,mkdir,readdir,readFile,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openVideoJobJournalCandidate } from '../src/runtime/video-job-journal.ts';
import { acceptVideoIntakeCandidate } from '../src/runtime/video-intake-handler.ts';
test('framed broker handler binds independently approved digest and retains original bytes',async()=>{
  const root=await mkdtemp(join(await realpath(tmpdir()),'smm-frame-intake-'));
  const input=join(root,'input');
  try{
    await mkdir(input,{mode:0o700});
    const j=await openVideoJobJournalCandidate(root);j.close();
    const mp4=Buffer.alloc(64,7);mp4.writeUInt32BE(16);mp4.write('ftyp',4);
    const approved={sha256:createHash('sha256').update(mp4).digest('hex'),byteLength:mp4.length};
    const h=parseVideoIntakeHeaderCandidate({version:1,operation:'receive',...approved});
    const frame=()=>Readable.from([encodeVideoIntakeHeaderCandidate(h),mp4]);
    const yes=async()=>{};
    await assert.rejects(acceptVideoIntakeCandidate(root,frame(),{...approved,sha256:'a'.repeat(64)},yes,yes));
    await assert.rejects(acceptVideoIntakeCandidate(root,frame(),approved,yes,async()=>{throw Error('mount unavailable');}));
    assert.deepEqual(await readdir(input),[]);
    const receipt=await acceptVideoIntakeCandidate(root,frame(),approved,yes,yes);
    assert.equal(receipt.request.sha256,approved.sha256);
    assert.equal(receipt.decoderVerified,false);
    assert.equal(receipt.publicationEnabled,false);
    assert.deepEqual(await readFile(join(input,'source.mp4')),mp4);
  }finally{await rm(root,{recursive:true,force:true});}
});

test('stacked systemd mounts require descriptor-selected identity and safe effective options',()=>{
  const hidden=mount.replace('71 32','70 32').replace('rw,nosuid','ro,nosuid');
  const stack=hidden+mount;
  assert.deepEqual(parseInstalledVideoMountCandidate(stack,'71'),{id:'71',device:'7:4',source:'/dev/loop4'});
  assert.deepEqual(parseInstalledVideoMountCandidate(mount+hidden,'71'),{id:'71',device:'7:4',source:'/dev/loop4'});
  for(const [raw,id] of [[stack,'70'],[stack,'99'],[mount+mount,'71'],
    [hidden.replaceAll('7:4','7:5').replaceAll('loop4','loop5')+mount,'71'],
    [hidden.replace(' / /var',' /other /var')+mount,'71'],
    [hidden+mount.replace('noexec,',''),'71']])
    assert.throws(()=>parseInstalledVideoMountCandidate(raw,id));
});
