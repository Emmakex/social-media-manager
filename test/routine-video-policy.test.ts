// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,realpath,writeFile,chmod,rm,symlink,unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROUTINE_MEDIA_HOST,ROUTINE_MEDIA_UK_HOST,ROUTINE_IMAGE_CONTENT_HOST } from '../src/runtime/routine-media-policy.ts';
import { VIDEO_STAGE_MAX_BYTES } from '../src/providers/chatgpt-video-stage.ts';
import { VIDEO_POLICY_FILE,VIDEO_GRANT_MS,VIDEO_ASSET_TTL_MS,VIDEO_QUOTA_BYTES,
  parseVideoPolicyCandidate,readVideoPolicyCandidate,createVideoAuthorityCandidate,createVideoQuotaCandidate } from '../src/runtime/routine-video-policy.ts';
const policy={mode:'owner-confirmed-video-v1',epoch:'a'.repeat(64),host:ROUTINE_MEDIA_HOST,ingestionEnabled:true};
async function rootTest(fn:(root:string)=>Promise<void>){
  const root=await mkdtemp(join(await realpath(tmpdir()),'smm-video-policy-'));
  try{await fn(root);}finally{await rm(root,{recursive:true,force:true});}
}
async function setPolicy(root:string,p=policy){
  await writeFile(join(root,VIDEO_POLICY_FILE),JSON.stringify(p)+'\n',{mode:0o600});
}
test('dedicated policy accepts exact schema only; no publication grant or image-policy reuse',()=>{
  assert.deepEqual(parseVideoPolicyCandidate(policy),policy);
  for(const p of [{...policy,executionEnabled:true},{...policy,mode:'owner-confirmed-media-v1'},
    {...policy,host:'*.blob.core.windows.net'},{...policy,host:ROUTINE_IMAGE_CONTENT_HOST},{...policy,mode:'owner-confirmed-media-v3'},{...policy,epoch:'short'}, {...policy,ingestionEnabled:'true'}])
    assert.throws(()=>parseVideoPolicyCandidate(p));
});
test('policy file must be canonical, private, owner-owned and not symlinked',async()=>{
  await rootTest(async root=>{
    const f=join(root,VIDEO_POLICY_FILE);
    await setPolicy(root);assert.deepEqual(await readVideoPolicyCandidate(root),policy);
    await chmod(f,0o644);await assert.rejects(readVideoPolicyCandidate(root));
    await chmod(f,0o600);await writeFile(f,JSON.stringify(policy,null,2));await assert.rejects(readVideoPolicyCandidate(root));
    await unlink(f);await writeFile(join(root,'other'),JSON.stringify(policy),{mode:0o600});
    await symlink(join(root,'other'),f);await assert.rejects(readVideoPolicyCandidate(root));
  });
});
test('authority rejects absence, wrong host, expiry, foreign grants and restart',async()=>{
  await rootTest(async root=>{
    let now=1000;const a=createVideoAuthorityCandidate(root,()=>now);
    await assert.rejects(a.issue(ROUTINE_MEDIA_HOST,now+1000));
    await setPolicy(root);
    await assert.rejects(a.issue(ROUTINE_MEDIA_UK_HOST,now+1000));
    await assert.rejects(a.issue(ROUTINE_IMAGE_CONTENT_HOST,now+1000));
    await assert.rejects(a.issue(ROUTINE_MEDIA_HOST,now+VIDEO_GRANT_MS+1));
    const g=await a.issue(ROUTINE_MEDIA_HOST,now+1000);await a.check(g);
    assert.equal(g.publicationEnabled,false);
    await assert.rejects(a.check({...g}));
    await assert.rejects(createVideoAuthorityCandidate(root,()=>now).check(g));
    now=g.expiresAt;await assert.rejects(a.check(g));
  });
});
test('observed removal and disable revoke prior grants even after restoration',async()=>{
  await rootTest(async root=>{
    const a=createVideoAuthorityCandidate(root,()=>1000);
    await setPolicy(root);
    const g=await a.issue(ROUTINE_MEDIA_HOST,2000);
    await setPolicy(root,{...policy,ingestionEnabled:false});await assert.rejects(a.check(g));
    await setPolicy(root);await assert.rejects(a.check(g));
    const h=await a.issue(ROUTINE_MEDIA_HOST,2000);
    await unlink(join(root,VIDEO_POLICY_FILE));await assert.rejects(a.check(h));
    await setPolicy(root);await assert.rejects(a.check(h));
    await a.check(await a.issue(ROUTINE_MEDIA_HOST,2000));
  });
});
test('quota admits one active transfer, two full-size reservations and no expiry bypass',()=>{
  let now=1000;const q=createVideoQuotaCandidate(()=>now);
  const a=q.reserve();assert.throws(()=>q.reserve());q.retain(a);
  const b=q.reserve();assert.equal(q.snapshot().reservedBytes,VIDEO_QUOTA_BYTES);q.retain(b);
  assert.throws(()=>q.reserve());now+=VIDEO_ASSET_TTL_MS;
  assert.equal(q.snapshot().expired,2);assert.throws(()=>q.reserve());
  assert.throws(()=>q.releaseAfterDeletion({...a}));q.releaseAfterDeletion(a);
  assert.equal(q.snapshot().reservedBytes,VIDEO_STAGE_MAX_BYTES);
  const c=q.reserve();assert.throws(()=>q.releaseAfterDeletion(a));q.releaseAfterDeletion(c);q.releaseAfterDeletion(b);
  assert.equal(q.snapshot().reservedBytes,0);
});
