// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,rm,chmod,lstat,readFile,writeFile,symlink,readdir,link } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PrivateImageStore,MAX_ASSET_TTL_MS } from '../src/storage/private-image-store.ts';
import { MAX_IMAGE_BYTES } from '../src/core/linkedin-image-plan.ts';

const workspace='smm-owner-workspace';
// Synthetic bytes are intentional: this store must only be called after normalization.
const fixture=()=>({bytes:Buffer.from('normalized image fixture'),mime:'image/png' as const,width:100,height:100,altText:'Example'});
async function sandbox<T>(run:(root:string)=>Promise<T>){
  const root=await mkdtemp(join(tmpdir(),'smm-private-image-'));
  try{await chmod(root,0o700);return await run(root);}
  finally{await rm(root,{recursive:true,force:true});}
}
test('private asset survives reopening, returns detached bytes, and never overwrites',async()=>sandbox(async root=>{
  const store=await PrivateImageStore.connect(root,()=>1000);
  const input=fixture(),expected=Buffer.from(input.bytes);
  const a=await store.putNormalized(workspace,input,2000);
  input.bytes.fill(0);
  const b=await store.putNormalized(workspace,fixture(),2000);
  assert.notEqual(a.image.assetId,b.image.assetId);
  const path=join(root,a.image.assetId+'.asset');
  assert.equal((await lstat(path)).mode&0o777,0o600);
  assert.equal((await readdir(root)).length,2);
  const reopened=await PrivateImageStore.connect(root,()=>1100);
  const result=await reopened.read(workspace,a.image.assetId);
  assert.deepEqual(result.meta,a);assert.deepEqual(result.bytes,expected);
  result.bytes.fill(0);
  assert.deepEqual((await reopened.read(workspace,a.image.assetId)).bytes,expected);
}));
test('workspace, expiry, limits and traversal fail closed',async()=>sandbox(async root=>{
  let now=1000;
  const store=await PrivateImageStore.connect(root,()=>now);
  const a=await store.putNormalized(workspace,fixture(),1000);
  const id=a.image.assetId;
  await assert.rejects(store.read('foreign',id));
  await assert.rejects(store.putNormalized('foreign',fixture(),1000));
  await assert.rejects(store.removeExpired('foreign',id));
  await assert.rejects(store.read(workspace,'../secret'));
  await assert.rejects(store.putNormalized(workspace,fixture(),MAX_ASSET_TTL_MS+1));
  await assert.rejects(store.putNormalized(workspace,fixture(),0));
  await assert.rejects(store.putNormalized(workspace,{...fixture(),bytes:Buffer.alloc(MAX_IMAGE_BYTES+1)},1000));
  await assert.rejects(store.putNormalized(workspace,{...fixture(),width:16000001},1000));
  assert.equal(await store.removeExpired(workspace,id),false);
  now=2000;
  await assert.rejects(store.read(workspace,id),/expired/);
  assert.equal(await store.removeExpired(workspace,id),true);
  assert.deepEqual(await readdir(root),[]);
}));
test('modified bytes, broad permissions, symlink and hardlink are rejected',async()=>sandbox(async root=>{
  const store=await PrivateImageStore.connect(root,()=>1000);
  const a=await store.putNormalized(workspace,fixture(),1000);
  const path=join(root,a.image.assetId+'.asset');
  const original=await readFile(path),changed=Buffer.from(original);changed[changed.length-1]^=1;
  await writeFile(path,changed);await assert.rejects(store.read(workspace,a.image.assetId),/integrity/);
  await writeFile(path,original);await chmod(path,0o644);
  await assert.rejects(store.read(workspace,a.image.assetId),/unsafe/);
  await chmod(path,0o600);
  const alias=join(root,'alias');await link(path,alias);
  await assert.rejects(store.read(workspace,a.image.assetId),/unsafe/);
  const fake='12345678-1234-4234-8234-123456789abc';
  await symlink(path,join(root,fake+'.asset'));
  await assert.rejects(store.read(workspace,fake));
  await chmod(root,0o755);await assert.rejects(PrivateImageStore.connect(root),/unsafe/);
  await chmod(root,0o700);
}));
test('parallel inserts use separate complete immutable files',async()=>sandbox(async root=>{
  const store=await PrivateImageStore.connect(root,()=>1000);
  const assets=await Promise.all(Array.from({length:8},(_,i)=>store.putNormalized(workspace,{...fixture(),altText:String(i)},2000)));
  assert.equal(new Set(assets.map(a=>a.image.assetId)).size,8);
  assert.equal((await readdir(root)).length,8);
  for(const a of assets)assert.deepEqual((await store.read(workspace,a.image.assetId)).meta,a);
}));
