// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseInstalledVideoMountCandidate } from '../src/runtime/video-installed-storage.ts';
import { writePreviewReplyCandidate } from '../src/runtime/video-preview-transport-candidate.ts';
const mount=(mode:string,id=42)=>id+' 1 7:0 / /var/lib/smm-video-broker/input '+mode+',nodev,nosuid,noexec - ext4 /dev/loop0 rw';
test('preview requires read-only visible mount without weakening writer guard',()=>{
  assert.equal(parseInstalledVideoMountCandidate(mount('rw')).id,'42');
  assert.throws(()=>parseInstalledVideoMountCandidate(mount('ro')));
  assert.equal(parseInstalledVideoMountCandidate(mount('ro'),'42','preview').id,'42');
  assert.throws(()=>parseInstalledVideoMountCandidate(mount('rw'),'42','preview'));
  const layered=mount('rw')+'\n'+mount('ro',43);
  assert.equal(parseInstalledVideoMountCandidate(layered,'43','preview').id,'43');
  assert.throws(()=>parseInstalledVideoMountCandidate(layered,'42','preview'));
});
test('nonblocking accepted stream writes exact frame once, handles partial writes and abort',async()=>{
  const frame=Buffer.alloc(131089,7),chunks:Buffer[]=[];let calls=0;
  await writePreviewReplyCandidate(frame,new AbortController().signal,async(b,offset,length)=>{
    if(++calls===1)throw Object.assign(Error('again'),{code:'EAGAIN'});
    assert.ok(length<=65536);
    const n=Math.min(length,8192);chunks.push(Buffer.from(b.subarray(offset,offset+n)));return n;
  });
  assert.deepEqual(Buffer.concat(chunks),frame);
  await assert.rejects(writePreviewReplyCandidate(frame,new AbortController().signal,async()=>0));
  const c=new AbortController();
  await assert.rejects(writePreviewReplyCandidate(frame,c.signal,async()=>{c.abort();return 1;}));
});
test('preview service template has a distinct private socket and no writer or provider permissions',()=>{
  const read=(name:string)=>readFileSync(new URL('../deploy/video/'+name,import.meta.url),'utf8');
  const s=read('smm-video-preview.socket'),u=read('smm-video-preview@.service');
  for(const x of ['ListenStream=/run/smm-video-preview.sock','SocketUser=ubuntu','SocketMode=0600','Accept=yes','MaxConnections=1'])assert.ok(s.includes(x));
  for(const x of ['User=smm-video-broker','PrivateNetwork=yes','ProtectHome=yes','ProtectSystem=strict','ReadOnlyPaths=/var/lib/smm-video-broker /var/lib/smm-video-broker/input /var/lib/smm-video-capacity','flock -w 3 -E 75','StandardInput=socket','StandardOutput=socket','RuntimeMaxSec=16s'])assert.ok(u.includes(x));
  assert.ok(!u.includes('flock -n '));
  assert.ok(!u.includes('ReadWritePaths='));
  assert.ok(!u.includes('EnvironmentFile='));
});
