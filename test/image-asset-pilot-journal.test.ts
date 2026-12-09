// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Real local filesystem journal, synthetic identities only; no provider access.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,chmod,readFile,readdir,stat,writeFile,symlink,rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createAssetPilotBinding,claimAssetPilot,inspectAssetPilotJournal } from '../src/storage/image-asset-pilot-journal.ts';
const now=1700000000000;
const binding=createAssetPilotBinding('linkedin-personal:'+'a'.repeat(64),'b'.repeat(64),now+60000);
const image='urn:li:image:CI_SYNTHETIC_1';
async function fixture(fn:(dir:string)=>Promise<void>){
  const root=await mkdtemp(join(tmpdir(),'smm-asset-journal-'));
  try{await chmod(root,0o700);await fn(join(root,'image-asset-pilot'));}
  finally{await rm(root,{recursive:true,force:true});}
}
test('asset pilot requires exact confirmation and permits a single durable claim across contenders',async()=>fixture(async dir=>{
  await assert.rejects(claimAssetPilot(dir,binding,'c'.repeat(64),now));
  await assert.rejects(claimAssetPilot(dir,binding,binding.hash,binding.expiresAt));
  const results=await Promise.allSettled([claimAssetPilot(dir,binding,binding.hash,now),claimAssetPilot(dir,binding,binding.hash,now)]);
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
  const win=results.find(r=>r.status==='fulfilled');assert.ok(win);
  assert.equal((await stat(dir)).mode&0o777,0o700);
  assert.equal((await inspectAssetPilotJournal(dir)).state,'unknown');
  const h=win.value;
  await h.initializing(now+1);await h.registered(image,now+2);await h.uploading(now+3);
  const receipt=await h.finish('uploaded-unverified',now+4);
  assert.deepEqual(receipt,{hash:binding.hash,stage:'outcome',image,state:'uploaded-unverified',
    readinessVerified:false,publicationEnabled:false,reconciliationRequired:true,retryAllowed:false});
  assert.deepEqual(await inspectAssetPilotJournal(dir),receipt);
  await assert.rejects(claimAssetPilot(dir,binding,binding.hash,now+5));
  await assert.rejects(h.finish('failed',now+5));
  const names=(await readdir(dir)).sort();assert.equal(names.length,5);
  for(const name of names){
    const file=join(dir,name);
    assert.equal((await stat(file)).mode&0o777,0o600);
    const data=await readFile(file,'utf8');
    assert.ok(!/https:|Bearer |uploadUrl|accessToken|altText/.test(data));
  }
}));
test('interrupted registration or upload is never resumable; known orphan image identity survives expiry',async()=>{
  for(const stage of ['initializing','registered','uploading'] as const)await fixture(async dir=>{
    const h=await claimAssetPilot(dir,binding,binding.hash,now);
    await h.initializing(now+1);
    if(stage!=='initializing')await h.registered(image,now+2);
    if(stage==='uploading')await h.uploading(now+3);
    const receipt=await inspectAssetPilotJournal(dir);
    assert.equal(receipt.stage,stage);assert.equal(receipt.state,'unknown');
    assert.equal(receipt.image,stage==='initializing'?null:image);
    assert.equal(receipt.reconciliationRequired,true);
    assert.equal(receipt.retryAllowed,false);
    const final=await h.finish('unknown',binding.expiresAt+1);
    assert.equal(final.image,receipt.image);assert.equal(final.retryAllowed,false);
    await assert.rejects(claimAssetPilot(dir,binding,binding.hash,now+10));
  });
});
test('journal rejects stage skipping, late writes, repeated and overlapping transitions',async()=>{
  await fixture(async dir=>{
    const h=await claimAssetPilot(dir,binding,binding.hash,now);
    await assert.rejects(h.uploading(now+1));
    await assert.rejects(h.initializing(now+2));
    assert.equal((await inspectAssetPilotJournal(dir)).stage,'claimed');
  });
  await fixture(async dir=>{
    const h=await claimAssetPilot(dir,binding,binding.hash,now);
    const r=await Promise.allSettled([h.initializing(now+1),h.finish('failed',now+1)]);
    assert.equal(r.filter(x=>x.status==='fulfilled').length,1);
    assert.equal((await inspectAssetPilotJournal(dir)).stage,'initializing');
    await h.registered(image,binding.expiresAt);
    assert.equal((await inspectAssetPilotJournal(dir)).image,image);
    await assert.rejects(h.uploading(binding.expiresAt+1));
    await assert.rejects(h.uploading(now+2));
  });
});
test('corrupt, unexpected, missing or symlinked journal events fail closed without replacement',async()=>{
  for(const kind of ['corrupt','extra','gap','symlink'] as const)await fixture(async dir=>{
    const h=await claimAssetPilot(dir,binding,binding.hash,now);
    if(kind==='corrupt')await writeFile(join(dir,'02-initializing.json'),'{',{mode:0o600,flag:'wx'});
    if(kind==='extra')await writeFile(join(dir,'unexpected.json'),'{}',{mode:0o600,flag:'wx'});
    if(kind==='gap')await writeFile(join(dir,'03-registered.json'),'{}',{mode:0o600,flag:'wx'});
    if(kind==='symlink')await symlink(join(dir,'01-claim.json'),join(dir,'02-initializing.json'));
    await assert.rejects(inspectAssetPilotJournal(dir));
    await assert.rejects(h.initializing(now+1));
    await assert.rejects(claimAssetPilot(dir,binding,binding.hash,now+2));
  });
});

test('diagnostic slot denies different account, image or original upload and requires bounded outcome code',async()=>{
  for(const kind of ['account','image','upload','incomplete','invalid-code'] as const)await fixture(async dir=>{
    const second=join(dir,'..','image-asset-pilot-diagnostic-02');
    const original=await claimAssetPilot(dir,binding,binding.hash,now);
    await original.initializing(now+1);await original.registered(image,now+2);
    if(kind==='upload')await original.uploading(now+3);
    if(kind!=='incomplete')await original.finish('unknown',now+4);
    const b=createAssetPilotBinding(kind==='account'?'linkedin-personal:'+'d'.repeat(64):binding.accountId,
      kind==='image'?'e'.repeat(64):binding.imageSha256,binding.expiresAt,'diagnostic-02');
    if(kind!=='invalid-code'){
      await assert.rejects(claimAssetPilot(second,b,b.hash,now+5));return;
    }
    const h=await claimAssetPilot(second,b,b.hash,now+5);
    await assert.rejects(h.finish('unknown',now+6));
    await assert.rejects(h.finish('unknown',now+7,'INITIAL_TIME'));
    assert.equal((await inspectAssetPilotJournal(second)).stage,'claimed');
  });
});

test('compatibility slot requires both retained predecessor outcomes and can be claimed only once',async()=>{
  for(const kind of ['missing','wrong-code','success'] as const)await fixture(async dir=>{
    const second=join(dir,'..','image-asset-pilot-diagnostic-02');
    const third=join(dir,'..','image-asset-pilot-compatibility-03');
    const first=await claimAssetPilot(dir,binding,binding.hash,now);
    await first.initializing(now+1);await first.registered(image,now+2);await first.finish('unknown',now+3);
    const b2=createAssetPilotBinding(binding.accountId,binding.imageSha256,binding.expiresAt,'diagnostic-02');
    const b3=createAssetPilotBinding(binding.accountId,binding.imageSha256,binding.expiresAt,'compatibility-03');
    assert.notEqual(b2.hash,b3.hash);
    await assert.rejects(claimAssetPilot(third,b3,b3.hash,now+4));
    if(kind==='missing')return;
    const h=await claimAssetPilot(second,b2,b2.hash,now+5);
    await h.initializing(now+6);await h.registered(image,now+7);
    await h.finish('unknown',now+8,kind==='wrong-code'?'SECOND_IDENTITY':'CAPABILITY_PATH_DENIED');
    if(kind==='wrong-code'){await assert.rejects(claimAssetPilot(third,b3,b3.hash,now+9));return;}
    const files1=await readdir(dir),files2=await readdir(second);
    const before1=await Promise.all(files1.map(n=>readFile(join(dir,n))));
    const before2=await Promise.all(files2.map(n=>readFile(join(second,n))));
    const attempts=await Promise.allSettled([claimAssetPilot(third,b3,b3.hash,now+9),claimAssetPilot(third,b3,b3.hash,now+9)]);
    assert.equal(attempts.filter(x=>x.status==='fulfilled').length,1);
    const win=attempts.find(x=>x.status==='fulfilled');assert.ok(win);
    await win.value.initializing(now+10);await win.value.registered(image,now+11);
    await win.value.finish('unknown',now+12,'PATH_ID_MISMATCH');
    assert.equal((await inspectAssetPilotJournal(third)).diagnostic,'PATH_ID_MISMATCH');
    assert.deepEqual(await Promise.all(files1.map(n=>readFile(join(dir,n)))),before1);
    assert.deepEqual(await Promise.all(files2.map(n=>readFile(join(second,n)))),before2);
    await assert.rejects(claimAssetPilot(third,b3,b3.hash,now+13));
  });
});

test('issued slot requires all three retained pre-upload outcomes and one exclusive claim',async()=>{
  for(const kind of ['missing','wrong-code','success'] as const)await fixture(async dir=>{
    const second=join(dir,'..','image-asset-pilot-diagnostic-02');
    const third=join(dir,'..','image-asset-pilot-compatibility-03');
    const fourth=join(dir,'..','image-asset-pilot-issued-04');
    const first=await claimAssetPilot(dir,binding,binding.hash,now);
    await first.initializing(now+1);await first.registered(image,now+2);await first.finish('unknown',now+3);
    const b2=createAssetPilotBinding(binding.accountId,binding.imageSha256,binding.expiresAt,'diagnostic-02');
    const b3=createAssetPilotBinding(binding.accountId,binding.imageSha256,binding.expiresAt,'compatibility-03');
    const b4=createAssetPilotBinding(binding.accountId,binding.imageSha256,binding.expiresAt,'issued-04');
    const h2=await claimAssetPilot(second,b2,b2.hash,now+4);
    await h2.initializing(now+5);await h2.registered(image,now+6);await h2.finish('unknown',now+7,'CAPABILITY_PATH_DENIED');
    await assert.rejects(claimAssetPilot(fourth,b4,b4.hash,now+8));
    if(kind==='missing')return;
    const h3=await claimAssetPilot(third,b3,b3.hash,now+8);
    await h3.initializing(now+9);await h3.registered(image,now+10);await h3.finish('unknown',now+11,kind==='wrong-code'?'PATH_ID_MISMATCH':'PATH_SEGMENT_COUNT_DENIED');
    if(kind==='wrong-code'){await assert.rejects(claimAssetPilot(fourth,b4,b4.hash,now+12));return;}
    const paths=[dir,second,third];
    const snapshot=async()=>Promise.all(paths.map(async p=>Promise.all((await readdir(p)).sort().map(n=>readFile(join(p,n))))));
    const before=await snapshot();
    const attempts=await Promise.allSettled([claimAssetPilot(fourth,b4,b4.hash,now+12),claimAssetPilot(fourth,b4,b4.hash,now+12)]);
    assert.equal(attempts.filter(x=>x.status==='fulfilled').length,1);
    const win=attempts.find(x=>x.status==='fulfilled');assert.ok(win);
    await win.value.initializing(now+13);await win.value.registered(image,now+14);await win.value.uploading(now+15);
    await win.value.finish('uploaded-unverified',now+16,'UPLOAD_ACCEPTED_UNVERIFIED');
    assert.equal((await inspectAssetPilotJournal(fourth)).diagnostic,'UPLOAD_ACCEPTED_UNVERIFIED');
    assert.deepEqual(await snapshot(),before);
    await assert.rejects(claimAssetPilot(fourth,b4,b4.hash,now+17));
  });
});
