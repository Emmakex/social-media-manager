// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Independently verify the exact embedded fixture without Pillow or provider I/O.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { inflateSync } from 'node:zlib';
import { ASSET_PILOT_FIXTURE_SHA256 } from '../src/providers/linkedin-image-asset-pilot.ts';
function crc32(bytes:Uint8Array){
  let crc=0xffffffff;
  for(const byte of bytes){
    crc^=byte;
    for(let i=0;i<8;i++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);
  }
  return (crc^0xffffffff)>>>0;
}
test('exact fixed asset-only PNG fully decompresses as metadata-free 256x256 RGB checkerboard fixture',async()=>{
  const source=await readFile(new URL('../src/providers/linkedin-image-asset-pilot.ts',import.meta.url),'utf8');
  const match=source.match(/const fixtureBase64='([A-Za-z0-9+/]+={0,2})';/);assert.ok(match);
  const bytes=Buffer.from(match[1],'base64');
  assert.equal(bytes.toString('base64'),match[1]);
  assert.equal(bytes.length,838);
  assert.equal(createHash('sha256').update(bytes).digest('hex'),ASSET_PILOT_FIXTURE_SHA256);
  assert.equal(bytes.subarray(0,8).toString('hex'),'89504e470d0a1a0a');
  let offset=8;
  const chunks=new Map<string,Buffer>();
  while(offset<bytes.length){
    assert.ok(offset+12<=bytes.length);
    const length=bytes.readUInt32BE(offset);
    assert.ok(offset+12+length<=bytes.length);
    const kind=bytes.subarray(offset+4,offset+8).toString('ascii');
    assert.ok(!chunks.has(kind));
    const data=bytes.subarray(offset+8,offset+8+length);
    assert.equal(crc32(bytes.subarray(offset+4,offset+8+length)),bytes.readUInt32BE(offset+8+length));
    chunks.set(kind,data);
    offset+=12+length;
  }
  assert.equal(offset,bytes.length);
  assert.deepEqual([...chunks.keys()],['IHDR','IDAT','IEND']);
  const ihdr=chunks.get('IHDR')!;
  assert.equal(ihdr.length,13);
  assert.equal(ihdr.readUInt32BE(0),256);assert.equal(ihdr.readUInt32BE(4),256);
  assert.deepEqual([...ihdr.subarray(8)],[8,2,0,0,0]); // 8-bit RGB, noninterlaced
  assert.equal(chunks.get('IEND')!.length,0);
  const stride=1+256*3;
  const pixels=inflateSync(chunks.get('IDAT')!,{maxOutputLength:stride*256});
  assert.equal(pixels.length,stride*256);
  const colors=new Map<string,number>();
  for(let y=0;y<256;y++){
    assert.equal(pixels[y*stride],0); // fixture uses unfiltered scanlines
    for(let x=0;x<256;x++){
      const n=y*stride+1+x*3;
      const color=pixels.subarray(n,n+3).toString('hex');
      colors.set(color,(colors.get(color)??0)+1);
    }
  }
  assert.deepEqual([...colors.entries()].sort(),[['208070',32768],['e0e8e0',32768]]);
  assert.equal(pixels.subarray(1,4).toString('hex'),'208070');
  assert.equal(pixels.subarray(1+128*3,4+128*3).toString('hex'),'e0e8e0');
});
