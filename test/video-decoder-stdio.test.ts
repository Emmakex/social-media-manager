// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable,PassThrough } from 'node:stream';
import { readVideoDecoderRequest } from '../src/runtime/video-decoder-stdio.ts';
import { createVideoWorkerRequest,encodeVideoWorkerMessage,VIDEO_WORKER_MESSAGE_MAX } from '../src/runtime/video-worker-contract.ts';
const now=()=>1000;
const q=createVideoWorkerRequest('a'.repeat(64),149254193,now());
test('decoder reads one canonical request fragmented over stdin',async()=>{
  const b=encodeVideoWorkerMessage(q);
  const input=Readable.from([b.subarray(0,7),b.subarray(7)]);
  assert.deepEqual(await readVideoDecoderRequest(input,now),q);
});
test('decoder rejects extra fields, duplicate keys, oversized input and expiry',async()=>{
  const buffers=[Buffer.from(JSON.stringify({...q,path:'/input/source.mp4'})),Buffer.from('{"version":1,"version":1}'),
    Buffer.alloc(VIDEO_WORKER_MESSAGE_MAX+1),Buffer.concat([encodeVideoWorkerMessage(q),Buffer.from('{}')])];
  for(const b of buffers)await assert.rejects(readVideoDecoderRequest(Readable.from([b]),now));
  await assert.rejects(readVideoDecoderRequest(Readable.from([encodeVideoWorkerMessage(q)]),()=>q.expiresAt));
});
test('decoder rejects incomplete frame at framing deadline',async()=>{
  const input=new PassThrough();
  const pending=readVideoDecoderRequest(input,now,30);
  input.write(Buffer.from('{'));
  await assert.rejects(pending);
  assert.equal(input.destroyed,true);
});
