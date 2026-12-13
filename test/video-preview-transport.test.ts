// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable,PassThrough } from 'node:stream';
import { createServer,createConnection } from 'node:net';
import { once } from 'node:events';
import { mkdtemp,chmod,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createVideoPreviewRequest,encodeVideoPreviewRequest,decodeVideoPreviewRequest,encodeVideoPreviewReply,decodeVideoPreviewReply } from '../src/runtime/video-preview-contract.ts';
import { serveVideoPreviewCandidate,exchangeVideoPreviewCandidate,readBoundedPreviewFrame } from '../src/runtime/video-preview-transport-candidate.ts';
const d={sha256:'a'.repeat(64),byteLength:32},signal=new AbortController().signal;
test('preview protocol binds one bounded range and binary payload to nonce and descriptor',()=>{
  const q=createVideoPreviewRequest(d,0,15),bytes=Buffer.alloc(16,7);
  assert.deepEqual(decodeVideoPreviewRequest(encodeVideoPreviewRequest(q)),q);
  const frame=encodeVideoPreviewReply(q,bytes);
  assert.deepEqual(decodeVideoPreviewReply(q,frame),bytes);
  assert.throws(()=>decodeVideoPreviewReply(createVideoPreviewRequest(d,0,15),frame));
  assert.throws(()=>decodeVideoPreviewReply({...q,sha256:'b'.repeat(64)},frame));
  const corrupted=Buffer.from(frame);corrupted[corrupted.length-1]^=1;
  assert.throws(()=>decodeVideoPreviewReply(q,corrupted));
  assert.throws(()=>decodeVideoPreviewReply(q,frame.subarray(0,-1)));
  assert.throws(()=>createVideoPreviewRequest(d,0,32));
  assert.throws(()=>createVideoPreviewRequest({...d,byteLength:160*1024*1024},0,4*1024*1024));
});
test('malformed, extra fields, duplicate keys and aborted streams deny before source read',async()=>{
  let reads=0;
  const q=createVideoPreviewRequest(d,0,15),frame=encodeVideoPreviewRequest(q);
  for(const bad of [Buffer.from(JSON.stringify({...q,path:'/etc/passwd'})),Buffer.from(JSON.stringify({...q,operation:'publish'})),
    Buffer.from(frame.toString().replace('"version":1','"version":1,"version":1')),Buffer.concat([frame,Buffer.from(' ')]),Buffer.alloc(513)]){
    await assert.rejects(serveVideoPreviewCandidate(Readable.from([bad]),async()=>{reads++;return Buffer.alloc(16);},signal));
  }
  assert.equal(reads,0);
  const p=new PassThrough(),c=new AbortController();
  const waiting=readBoundedPreviewFrame(p,512,c.signal);p.write(Buffer.from('{'));c.abort();await assert.rejects(waiting);assert.ok(p.destroyed);
});
test('actual private Unix stream round trip and no retry on invalid response',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'smm-vpreview-'));await chmod(dir,0o700);
  const path=join(dir,'preview.sock');let reads=0,corrupt=false;
  const server=createServer({allowHalfOpen:true},socket=>{
    socket.on('error',()=>{});
    const abort=new AbortController();socket.once('close',()=>abort.abort());
    void serveVideoPreviewCandidate(socket,async(descriptor,first,last)=>{
      reads++;assert.deepEqual(descriptor,d);assert.equal(first,8);assert.equal(last,23);return Buffer.alloc(16,9);
    },abort.signal).then(reply=>{if(corrupt)reply[reply.length-1]^=1;socket.end(reply);},()=>socket.destroy());
  });
  try{
    server.listen(path);await once(server,'listening');await chmod(path,0o600);
    const get=()=>exchangeVideoPreviewCandidate(createConnection({path,allowHalfOpen:true}),d,8,23,signal);
    assert.deepEqual(await get(),Buffer.alloc(16,9));assert.equal(reads,1);
    corrupt=true;await assert.rejects(get());assert.equal(reads,2);
  }finally{
    await new Promise<void>(ok=>server.close(()=>ok()));await rm(dir,{recursive:true,force:true});
  }
});
