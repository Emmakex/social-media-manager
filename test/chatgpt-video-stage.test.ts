// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp,chmod,readFile,readdir,stat,rm,symlink,realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { stageVideoReplyCandidate,VIDEO_STAGE_MAX_BYTES } from '../src/providers/chatgpt-video-stage.ts';
const fixture=Buffer.from('000000106674797069736f6d0000000064617461','hex');
async function* chunks(data:Uint8Array){yield data.subarray(0,3);yield data.subarray(3,9);yield data.subarray(9);}
function reply(data:Uint8Array=fixture){return {status:200,headers:{'content-type':'video/mp4','content-length':String(data.byteLength)},body:chunks(data)};}
async function withRoot(fn:(root:string)=>Promise<void>){
  const root=await mkdtemp(join(await realpath(tmpdir()),'smm-video-test-'));
  try{await fn(root);}finally{await rm(root,{recursive:true,force:true});}
}
test('stages exact original bytes across fragmented headers with private modes and digest',async()=>{
  await withRoot(async root=>{
    const s=await stageVideoReplyCandidate(root,reply());
    assert.deepEqual(await readFile(s.path),fixture);
    assert.equal(s.sha256,createHash('sha256').update(fixture).digest('hex'));
    assert.equal(s.byteLength,fixture.length);
    assert.equal((await stat(s.path)).mode&0o777,0o600);
    assert.equal((await stat(s.directory)).mode&0o777,0o700);
    assert.equal(s.decoderVerified,false);assert.equal(s.publicationEnabled,false);
  });
});
test('rejects invalid HTTP metadata before private staging',async()=>{
  await withRoot(async root=>{
    for(const headers of [
      {'content-type':'application/octet-stream'}, {'content-length':'0'},
      {'content-length':String(VIDEO_STAGE_MAX_BYTES+1)}, {'content-length':['20','20']},
      {'content-encoding':'gzip'}, {'content-range':'bytes 0-19/20'},
      {'content-length':undefined}
    ]){
      const r=reply();await assert.rejects(stageVideoReplyCandidate(root,{...r,headers:{...r.headers,...headers}}));
    }
    await assert.rejects(stageVideoReplyCandidate(root,{...reply(),status:302}));
    assert.deepEqual(await readdir(root),[]);
  });
});
test('truncation, overflow, bogus signature and stream errors remove partial artifacts',async()=>{
  await withRoot(async root=>{
    for(const r of [
      {...reply(),body:chunks(fixture.subarray(0,-1))},
      {...reply(),body:chunks(Buffer.concat([fixture,Buffer.from([1])]))},
      reply(Buffer.alloc(fixture.length)),
      {...reply(),body:(async function*(){yield fixture.subarray(0,8);throw Error('private upstream detail');})()}
    ]){
      await assert.rejects(stageVideoReplyCandidate(root,r),{message:'video staging rejected or unavailable'});
      assert.deepEqual(await readdir(root),[]);
    }
  });
});
test('aborted staging fails closed and leaves no partial files',async()=>{
  await withRoot(async root=>{
    const c=new AbortController();
    const body=(async function*(){yield fixture.subarray(0,8);c.abort();yield fixture.subarray(8);})();
    await assert.rejects(stageVideoReplyCandidate(root,{...reply(),body},c.signal));
    assert.deepEqual(await readdir(root),[]);
  });
});
test('rejects non-private and symlink roots',async()=>{
  await withRoot(async root=>{
    await chmod(root,0o755);
    await assert.rejects(stageVideoReplyCandidate(root,reply()));
    await chmod(root,0o700);
    await symlink(root,join(root,'alias'));
    await assert.rejects(stageVideoReplyCandidate(join(root,'alias'),reply()));
    assert.deepEqual(await readdir(root),['alias']);
  });
});
test('large synthetic stream is staged in bounded chunks without buffering the full video',async()=>{
  await withRoot(async root=>{
    const length=150_000_000,chunk=Buffer.alloc(64*1024,0x61);
    const expected=createHash('sha256');
    const body=(async function*(){
      expected.update(fixture);yield fixture;
      for(let left=length-fixture.length;left>0;){
        const b=chunk.subarray(0,Math.min(left,chunk.length));left-=b.length;
        expected.update(b);yield b;
      }
    })();
    const s=await stageVideoReplyCandidate(root,{status:200,headers:{'content-type':'video/mp4','content-length':String(length)},body});
    assert.equal(s.byteLength,length);assert.equal((await stat(s.path)).size,length);
    assert.equal(s.sha256,expected.digest('hex'));
  });
});
