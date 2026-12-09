// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,rm,readdir,lstat,readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeMultimediaPackage,writeMultimediaPackage } from '../scripts/prepare-multimedia.ts';
import { parseIntegratedMediaConfig } from '../src/runtime/integrated-media-config.ts';
import { verifyOwnerPassword } from '../src/runtime/owner-session.ts';
test('module package has no new OAuth configuration or gates',async()=>{
  assert.equal((await makeMultimediaPackage())['multimedia.json'].mode,'integrated-media');
  const parent=await mkdtemp(join(tmpdir(),'smm-multimedia-package-')),root=join(parent,'private');
  try{
    await writeMultimediaPackage(root);
    await assert.rejects(writeMultimediaPackage(root));
    assert.deepEqual((await readdir(root)).sort(),['media-assets','multimedia.json','owner-browser-keys.json']);
    for(const n of await readdir(root)){const st=await lstat(join(root,n));assert.equal(st.mode&0o7777,st.isDirectory()?0o700:0o600);}
    const json=async(n:string)=>JSON.parse(await readFile(join(root,n),'utf8'));
    const cfg=parseIntegratedMediaConfig(await json('multimedia.json')),keys=await json('owner-browser-keys.json');
    assert.equal(await verifyOwnerPassword(cfg.reviewVerifier,keys.reviewPassword),true);
    assert.equal(await verifyOwnerPassword(cfg.executionVerifier,keys.reviewPassword),false);
    assert.equal(await verifyOwnerPassword(cfg.executionVerifier,keys.executionPassword),true);
  }finally{await rm(parent,{recursive:true,force:true});}
});
