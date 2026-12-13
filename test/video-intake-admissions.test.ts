// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,realpath,mkdir,writeFile,rm,chmod } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openVideoIntakeAdmissionsCandidate } from '../src/runtime/video-intake-admissions.ts';
import { openVideoIntakeApprovalCandidate } from '../src/runtime/video-intake-approval.ts';
const approval={version:1,purpose:'receive-only',approvalId:'a'.repeat(64),sha256:'b'.repeat(64),byteLength:149254193,issuedAt:1000,expiresAt:121000};
async function fixture(fn:(root:string,authority:string)=>Promise<void>){
  const root=await mkdtemp(join(await realpath(tmpdir()),'smm-vadmission-'));
  const authority=join(root,'authority');
  try{await mkdir(authority,{mode:0o755});await chmod(authority,0o755);await writeFile(join(authority,'video-intake-approval.json'),JSON.stringify(approval),{mode:0o444});await fn(root,authority);}
  finally{await rm(root,{recursive:true,force:true});}
}
test('consumed approval remains denied after closing and reopening ledger',async()=>{
  await fixture(async(root,authority)=>{
    const now=()=>1000,owner=process.getuid!();
    const a=await openVideoIntakeAdmissionsCandidate(root,now);
    try{
      const grant=await openVideoIntakeApprovalCandidate(authority,now,owner);
      assert.deepEqual(await grant.consume(a),grant.approved);
      await assert.rejects(grant.consume(a));
      const b=await openVideoIntakeAdmissionsCandidate(root,now);
      try{assert.throws(()=>b.consume(approval));}finally{b.close();}
    }finally{a.close();}
    const reopened=await openVideoIntakeAdmissionsCandidate(root,now);
    try{
      const fresh=await openVideoIntakeApprovalCandidate(authority,now,owner);
      await assert.rejects(fresh.consume(reopened));
      assert.throws(()=>reopened.consume({...approval,sha256:'c'.repeat(64)}));
      assert.equal(reopened.consume({...approval,approvalId:'d'.repeat(64)}).consumed,true);
    }finally{reopened.close();}
  });
});
test('expired or malformed approvals cannot be consumed and do not reserve IDs',async()=>{
  await fixture(async(root)=>{
    let time=121000;
    const a=await openVideoIntakeAdmissionsCandidate(root,()=>time);
    try{
      assert.throws(()=>a.consume(approval));
      time=1000;
      assert.throws(()=>a.consume({...approval,purpose:'publish'}));
      assert.equal(a.consume(approval).consumed,true);
    }finally{a.close();}
  });
});
