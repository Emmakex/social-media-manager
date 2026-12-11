// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,mkdir,rm,readdir,chmod,writeFile,symlink,utimes } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { PrivateImageStore } from '../src/storage/private-image-store.ts';
import { QuotaImageStore, DEFAULT_MEDIA_QUOTA } from '../src/storage/quota-image-store.ts';
import { sweepMediaAssets } from '../src/runtime/media-maintenance.ts';

const workspace='smm-owner-workspace';
const bytes=Buffer.from([137,80,78,71,13,10,26,10,1,2,3]);
const input={bytes,mime:'image/png' as const,width:1,height:1,altText:'synthetic'};
async function fixture(fn:(parent:string,root:string)=>Promise<void>){
  const parent=await mkdtemp(join(tmpdir(),'smm-maintenance-'));
  const root=join(parent,'media-assets');
  try{await chmod(parent,0o700);await mkdir(root,{mode:0o700});await fn(parent,root);}
  finally{await rm(parent,{recursive:true,force:true});}
}
test('offline sweep expires only due assets after store recreation, without a gate or gateway',async()=>fixture(async(_,root)=>{
  let now=1700000000000;
  const base=await PrivateImageStore.connect(root,()=>now);
  const store=new QuotaImageStore(root,base,DEFAULT_MEDIA_QUOTA,()=>now);
  const due=await store.putNormalized(workspace,input,1000);
  const retained=await store.putNormalized(workspace,input,60000);
  now=due.expiresAt;
  const r=await sweepMediaAssets(root,()=>now);
  assert.equal(r.expired,1);assert.equal(r.files,1);
  assert.deepEqual(await readdir(root),[retained.image.assetId+'.asset']);
  assert.deepEqual((await store.read(workspace,retained.image.assetId)).bytes,bytes);
  assert.equal((await sweepMediaAssets(root,()=>now)).expired,0);
}));
test('offline sweep respects existing lock and does not steal it',async()=>fixture(async(_,root)=>{
  const lock=join(root,'.smm-quota-lock');
  await mkdir(lock,{mode:0o700});
  await assert.rejects(sweepMediaAssets(root),/busy or recovery/);
  assert.deepEqual(await readdir(root),['.smm-quota-lock']);
}));
test('offline sweep denies arbitrary roots, broad permissions and symlink aliases',async()=>fixture(async(parent,root)=>{
  await assert.rejects(sweepMediaAssets(parent));
  await chmod(parent,0o755);await assert.rejects(sweepMediaAssets(root));await chmod(parent,0o700);
  const alias=join(parent,'alias');await symlink(root,alias);await assert.rejects(sweepMediaAssets(alias));
  await chmod(root,0o755);await assert.rejects(sweepMediaAssets(root));
}));
test('offline sweep rejects corrupt asset and retains evidence for review',async()=>fixture(async(_,root)=>{
  const name=randomUUID()+'.asset';
  await writeFile(join(root,name),'corrupt',{mode:0o600});
  await assert.rejects(sweepMediaAssets(root));
  assert.deepEqual(await readdir(root),[name]);
}));
test('offline sweep removes only sufficiently old pending files',async()=>fixture(async(_,root)=>{
  const now=1700000000000;
  const old='.pending-'+randomUUID(),recent='.pending-'+randomUUID();
  await writeFile(join(root,old),'partial',{mode:0o600});
  await writeFile(join(root,recent),'partial',{mode:0o600});
  await utimes(join(root,old),(now-3600001)/1000,(now-3600001)/1000);
  await utimes(join(root,recent),(now-1000)/1000,(now-1000)/1000);
  const r=await sweepMediaAssets(root,()=>now);
  assert.equal(r.orphaned,1);assert.deepEqual(await readdir(root),[recent]);
}));
