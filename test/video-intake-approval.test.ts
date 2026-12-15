// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,realpath,chmod,writeFile,rename,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseVideoIntakeApprovalCandidate,openVideoIntakeApprovalCandidate } from '../src/runtime/video-intake-approval.ts';
const approval={version:1,purpose:'receive-only',approvalId:'a'.repeat(64),sha256:'b'.repeat(64),
  byteLength:149254193,issuedAt:1000,expiresAt:121000};
test('receive-only approval binds exact bytes and maximum duration',()=>{
  assert.equal(parseVideoIntakeApprovalCandidate(approval,1000).byteLength,149254193);
  for(const a of [{...approval,purpose:'publish'},{...approval,expiresAt:121001},{...approval,issuedAt:1001},
    {...approval,byteLength:160*1024*1024+1},{...approval,url:'https://example.invalid'}])
    assert.throws(()=>parseVideoIntakeApprovalCandidate(a,1000));
  assert.throws(()=>parseVideoIntakeApprovalCandidate(approval,121000));
});
test('approval file replacement permanently revokes the existing process grant',async()=>{
  const root=await mkdtemp(join(await realpath(tmpdir()),'smm-vapproval-'));
  const path=join(root,'video-intake-approval.json');
  try{
    await chmod(root,0o755);
    await writeFile(path,JSON.stringify(approval),{mode:0o444});
    const owner=process.getuid!(),grant=await openVideoIntakeApprovalCandidate(root,()=>1000,owner);
    assert.deepEqual(grant.approved,{sha256:approval.sha256,byteLength:approval.byteLength});
    await grant.check();
    await rename(path,path+'.old');
    await writeFile(path,JSON.stringify(approval),{mode:0o444});
    await assert.rejects(grant.check());
    await rm(path);await rename(path+'.old',path);
    await assert.rejects(grant.check());
  }finally{await rm(root,{recursive:true,force:true});}
});
test('expiry and unsafe approval mode deny authority',async()=>{
  const root=await mkdtemp(join(await realpath(tmpdir()),'smm-vapproval-'));
  const path=join(root,'video-intake-approval.json');
  try{
    await chmod(root,0o755);await writeFile(path,JSON.stringify(approval),{mode:0o444});
    let now=1000;const owner=process.getuid!();
    const grant=await openVideoIntakeApprovalCandidate(root,()=>now,owner);
    now=121000;await assert.rejects(grant.check());
    now=1000;await chmod(path,0o644);
    await assert.rejects(openVideoIntakeApprovalCandidate(root,()=>now,owner));
  }finally{await rm(root,{recursive:true,force:true});}
});
