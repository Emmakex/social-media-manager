// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { identifyVideoReplyCandidate } from '../src/providers/chatgpt-video-download.ts';
const bytes=Buffer.alloc(64,7);bytes.writeUInt32BE(16);bytes.write('ftyp',4,'ascii');
const reply=(body:AsyncIterable<Uint8Array>,extra:Record<string,string>={},complete=()=>true)=>({status:200,headers:{'content-type':'video/mp4','content-length':'64',...extra},body,complete});
async function* chunks(data=bytes){yield data.subarray(0,5);yield data.subarray(5,11);yield data.subarray(11);}
test('stream identity checks exact complete MP4 bytes and retains descriptor only',async()=>{
  let checks=0;const actual=await identifyVideoReplyCandidate(reply(chunks()),async()=>{checks++;});
  assert.deepEqual(actual,{sha256:createHash('sha256').update(bytes).digest('hex'),byteLength:64});assert.ok(checks>=5);
});
test('stream identity rejects oversize, partial, excess, invalid ftyp, encoded and unauthorized responses',async()=>{
  const bad=Buffer.from(bytes);bad.write('xxxx',4);
  for(const r of [reply(chunks(),{'content-length':String(160*1024*1024+1)}),reply(chunks(bytes.subarray(0,63))),
    reply(chunks(Buffer.concat([bytes,Buffer.from([1])]))),reply(chunks(bad)),reply(chunks(),{'content-encoding':'gzip'}),reply(chunks(),{},()=>false)])
    await assert.rejects(identifyVideoReplyCandidate(r,async()=>{}));
  let n=0;await assert.rejects(identifyVideoReplyCandidate(reply(chunks()),async()=>{if(++n===3)throw Error('revoked');}));
  await assert.rejects(identifyVideoReplyCandidate(reply(chunks()),async()=>{},AbortSignal.abort()));
});
