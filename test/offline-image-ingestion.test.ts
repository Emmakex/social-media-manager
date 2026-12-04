// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,chmod,rm,readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PrivateImageStore } from '../src/storage/private-image-store.ts';
import { OfflineImageIngestion,parseNormalizerOutput,MAX_NORMALIZER_OUTPUT } from '../src/service/offline-image-ingestion.ts';
const workspace='smm-owner-workspace';
// Synthetic signatures only; actual decoder is exercised by separate integration.
const bytes=Buffer.from([137,80,78,71,13,10,26,10,1,2,3]);
const meta={mime:'image/png',width:1,height:1,byteLength:bytes.length};
const output=(header=JSON.stringify(meta),payload=bytes)=>Buffer.concat([Buffer.from(header+'\n'),payload]);
test('strict normalized output accepts only canonical metadata and exact bytes',()=>{
  const parsed=parseNormalizerOutput(output());assert.deepEqual(parsed.bytes,bytes);
  for(const header of [
    '{}',JSON.stringify({...meta,width:0}),JSON.stringify({...meta,width:16000001}),
    JSON.stringify({...meta,byteLength:1}),JSON.stringify({...meta,mime:'image/jpeg'}),
    JSON.stringify({...meta,unexpected:true}),JSON.stringify(meta).replace('{','{"mime":"image/png",'),
    JSON.stringify(meta,null,2),'x'.repeat(257)
  ])assert.throws(()=>parseNormalizerOutput(output(header)));
  assert.throws(()=>parseNormalizerOutput(Buffer.alloc(MAX_NORMALIZER_OUTPUT+1)));
  assert.throws(()=>parseNormalizerOutput(output(JSON.stringify(meta),Buffer.alloc(bytes.length))));
});
test('ingestion rejects foreign workspace and concurrent calls, persists only after validated output',async()=>{
  const root=await mkdtemp(join(tmpdir(),'smm-ingest-'));
  try{
    await chmod(root,0o700);
    const store=await PrivateImageStore.connect(root,()=>1000);
    let resolve!:(x:Uint8Array)=>void,observed:Buffer|undefined,calls=0;
    const service=new OfflineImageIngestion(input=>{calls++;observed=input;return new Promise(ok=>{resolve=ok;});},store);
    const input=Buffer.from('original');
    await assert.rejects(service.ingest('other',input,'alt',1000));
    await assert.rejects(service.ingest(workspace,input,'x'.repeat(1001),1000));
    assert.equal(calls,0);
    const pending=service.ingest(workspace,input,'alt',1000);
    input.fill(0);assert.equal(observed?.toString(),'original');
    await assert.rejects(service.ingest(workspace,input,'alt',1000),/busy/);
    resolve(output());
    const asset=await pending;
    assert.deepEqual((await store.read(workspace,asset.image.assetId)).bytes,bytes);
    assert.equal(asset.image.altText,'alt');
    const invalid=service.ingest(workspace,input,'alt',1000);
    resolve(Buffer.from('invalid'));
    await assert.rejects(invalid);
    assert.equal((await readdir(root)).length,1);
    const final=service.ingest(workspace,input,'alt',1000);
    resolve(output());await final;
    assert.equal((await readdir(root)).length,2);
  }finally{await rm(root,{recursive:true,force:true});}
});
