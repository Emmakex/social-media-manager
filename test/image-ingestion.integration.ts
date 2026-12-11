// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Disposable CI only. spawnSync is a bounded test runner, NOT the production sandbox.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp,chmod,rm,readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { isAbsolute,join,resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { PrivateImageStore } from '../src/storage/private-image-store.ts';
import { OfflineImageIngestion,MAX_NORMALIZER_OUTPUT } from '../src/service/offline-image-ingestion.ts';
const workspace='smm-owner-workspace';
test('real Python normalization persists normalized JPEG, PNG and static WebP bytes through TypeScript bridge',async()=>{
  const python=process.env.SMM_MEDIA_PYTHON;
  assert.ok(python&&isAbsolute(python),'CI must supply absolute Python path');
  const root=await mkdtemp(join(tmpdir(),'smm-media-e2e-'));
  try{
    await chmod(root,0o700);
    const store=await PrivateImageStore.connect(root,()=>1000);
    const run=(args:string[],input?:Buffer)=>{
      const r=spawnSync(python,args,{input,maxBuffer:MAX_NORMALIZER_OUTPUT,timeout:15000,killSignal:'SIGKILL',
        env:{PATH:'/usr/bin:/bin',LANG:'C.UTF-8'}});
      if(r.error||r.status!==0)throw Error('offline worker rejected image');
      return r.stdout;
    };
    const service=new OfflineImageIngestion(async input=>run(['-I',resolve('media/normalize_image.py')],input),store);
    for(const format of ['JPEG','PNG','WEBP']){
      const original=run(['-I','-c',"from PIL import Image; import sys; Image.new('RGB',(32,24),'red').save(sys.stdout.buffer,sys.argv[1])",format]);
      const asset=await service.ingest(workspace,original,'Red sample',1000);
      const stored=await store.read(workspace,asset.image.assetId);
      assert.equal(asset.image.mime,format==='JPEG'?'image/jpeg':'image/png');
      assert.equal(asset.image.width,32);assert.equal(asset.image.height,24);
      assert.equal(asset.image.sha256,createHash('sha256').update(stored.bytes).digest('hex'));
      const normalized=run(['-I',resolve('media/normalize_image.py')],original);
      assert.deepEqual(stored.bytes,normalized.subarray(normalized.indexOf(10)+1));
    }
    await assert.rejects(service.ingest(workspace,Buffer.from('invalid'),'alt',1000));
    assert.equal((await readdir(root)).length,3);
  }finally{await rm(root,{recursive:true,force:true});}
});
