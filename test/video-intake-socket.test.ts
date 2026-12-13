// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,realpath,mkdir,rm,readdir,readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { createConnection } from 'node:net';
import { once } from 'node:events';
import { openVideoJobJournalCandidate } from '../src/runtime/video-job-journal.ts';
import { startVideoIntakeSocketCandidate,sendVideoIntakeSocketCandidate } from '../src/runtime/video-intake-socket.ts';
import { encodeVideoIntakeHeaderCandidate } from '../src/runtime/video-intake-frame.ts';
const bytes=Buffer.alloc(149000,7);bytes.writeUInt32BE(16);bytes.write('ftyp',4);
const approved={sha256:createHash('sha256').update(bytes).digest('hex'),byteLength:bytes.length};
const yes=async()=>{};
async function fixture(fn:(root:string,socket:string)=>Promise<void>){
  const root=await mkdtemp(join(await realpath(tmpdir()),'smm-vsock-'));
  const socket=join(root,'socket');
  try{await mkdir(socket,{mode:0o700});await mkdir(join(root,'input'),{mode:0o700});
    const j=await openVideoJobJournalCandidate(root);j.close();await fn(root,socket);}
  finally{await rm(root,{recursive:true,force:true});}
}
const body=async function*(){yield bytes.subarray(0,5);yield bytes.subarray(5);};
test('real private socket streams exact bytes, queues once and redacts receipt',async()=>{
  await fixture(async(root,socket)=>{
    const s=await startVideoIntakeSocketCandidate(socket,root,approved,yes,yes);
    try{
      const r=await sendVideoIntakeSocketCandidate(socket,approved,body());
      assert.deepEqual(r,{version:1,state:'queued',decoderVerified:false,publicationEnabled:false});
      assert.deepEqual(await readFile(join(root,'input/source.mp4')),bytes);
      await assert.rejects(sendVideoIntakeSocketCandidate(socket,approved,body()));
      const j=await openVideoJobJournalCandidate(root,Date.now,true);
      try{assert.equal(j.status().state,'queued');}finally{j.close();}
    }finally{await s.close();}
  });
});
test('wrong approved digest consumes one-shot socket without writing media',async()=>{
  await fixture(async(root,socket)=>{
    const s=await startVideoIntakeSocketCandidate(socket,root,approved,yes,yes);
    try{
      await assert.rejects(sendVideoIntakeSocketCandidate(socket,{...approved,sha256:'a'.repeat(64)},body()));
      await assert.rejects(sendVideoIntakeSocketCandidate(socket,approved,body()));
      assert.deepEqual(await readdir(join(root,'input')),[]);
    }finally{await s.close();}
  });
});
test('stalled partial stream times out and never queues a job',async()=>{
  await fixture(async(root,socket)=>{
    const s=await startVideoIntakeSocketCandidate(socket,root,approved,yes,yes,{totalMs:1500,idleMs:150});
    try{
      const c=createConnection(join(socket,'video-intake.sock'));
      c.on('error',()=>{});
      await once(c,'connect');
      const closed=new Promise<void>(ok=>c.once('close',()=>ok()));
      c.write(Buffer.concat([encodeVideoIntakeHeaderCandidate({version:1,operation:'receive',...approved}),bytes.subarray(0,8)]));
      await closed;
      await s.close();
      const j=await openVideoJobJournalCandidate(root,Date.now,true);
      try{assert.equal(j.status().state,'idle');}finally{j.close();}
      assert.ok((await readdir(join(root,'input'))).every(x=>x==='.incoming.mp4'));
    }finally{await s.close();}
  });
});
