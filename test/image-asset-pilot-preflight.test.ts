// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Local-only preflight and journal inspection; synthetic sealed enrollment.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,mkdir,chmod,readFile,readdir,stat,symlink,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { saveOwnerEnrollment } from '../src/providers/linkedin-vault.ts';
import { linkedInScopes } from '../src/providers/linkedin-identity.ts';
import { prepareLinkedInAssetPilotCandidate,ASSET_PILOT_FIXTURE_SHA256 } from '../src/providers/linkedin-image-asset-pilot.ts';
import { claimAssetPilot } from '../src/storage/image-asset-pilot-journal.ts';
import { prepareOwnerAssetPilot,inspectOwnerAssetPilot } from '../src/service/image-asset-pilot-preflight.ts';
const now=1700000000000,clock=()=>now;
const credentials={clientId:'fixture-private-app',clientSecret:'fixture-private-secret',accessToken:'fixture-private-token'};
const member={subject:'fixture-private-subject',displayName:'Fixture Owner',expiresAt:now/1000+3600,scopes:linkedInScopes};
async function fixture(fn:(root:string,parent:string,dir:string)=>Promise<void>){
  const root=await mkdtemp(join(tmpdir(),'smm-asset-preflight-'));
  const vault=join(root,'.smm-linkedin-personal');
  const parent=join(root,'.smm-linkedin-image-pilot');
  try{
    await chmod(root,0o700);
    await saveOwnerEnrollment(vault,credentials,member);
    const key=await readFile(join(vault,'vault.key')),cipher=await readFile(join(vault,'account.enc.json'));
    await fn(root,parent,join(parent,'image-asset-pilot'));
    assert.deepEqual(await readFile(join(vault,'vault.key')),key);
    assert.deepEqual(await readFile(join(vault,'account.enc.json')),cipher);
  }finally{await rm(root,{recursive:true,force:true});}
}
test('owner asset preflight creates only private parent and produces redacted local binding without network',async()=>fixture(async(root,parent)=>{
  const prior=await inspectOwnerAssetPilot(root);
  assert.deepEqual(prior,{state:'not-started',claimPresent:false,publicationEnabled:false,liveExecutionEnabled:false});
  assert.deepEqual(await readdir(root),['.smm-linkedin-personal']);
  const before=globalThis.fetch;
  globalThis.fetch=async()=>{throw Error('network forbidden');};
  try{
    const report=await prepareOwnerAssetPilot(root,clock);
    const expected=await prepareLinkedInAssetPilotCandidate(root,now+600000,clock);
    assert.equal(report.hash,expected.hash);assert.equal(report.imageSha256,ASSET_PILOT_FIXTURE_SHA256);
    assert.equal(report.preflightOnly,true);assert.equal(report.identityEvidence,'local-enrollment-only');
    assert.equal(report.liveExecutionEnabled,false);assert.equal(report.publicationEnabled,false);
    assert.equal(report.claimPresent,false);assert.equal(report.readinessVerified,false);
    for(const secret of [...Object.values(credentials),member.subject,member.displayName,root,expected.accountId])
      assert.ok(!JSON.stringify(report).includes(secret));
    assert.equal((await stat(parent)).mode&0o777,0o700);
    assert.deepEqual(await readdir(parent),[]);
    assert.deepEqual(await prepareOwnerAssetPilot(root,clock),report);
  }finally{globalThis.fetch=before;}
}));
test('owner asset preflight refuses an existing claim and status never leaks registered image identifier',async()=>fixture(async(root,parent,dir)=>{
  await prepareOwnerAssetPilot(root,clock);
  const b=await prepareLinkedInAssetPilotCandidate(root,now+600000,clock);
  const h=await claimAssetPilot(dir,b,b.hash,now);
  await h.initializing(now+1);await h.registered('urn:li:image:PRIVATE_FIXTURE',now+2);
  const before=await readdir(dir);
  await assert.rejects(prepareOwnerAssetPilot(root,clock));
  const status=await inspectOwnerAssetPilot(root);
  assert.equal(status.state,'unknown');assert.equal(status.claimPresent,true);
  assert.equal('imageIdRecorded' in status&&status.imageIdRecorded,true);
  assert.ok(!JSON.stringify(status).includes('PRIVATE_FIXTURE'));
  assert.equal(status.liveExecutionEnabled,false);
  assert.deepEqual(await readdir(dir),before);
  assert.deepEqual(await readdir(parent),['image-asset-pilot']);
}));
test('preflight and status fail closed on unsafe parent or incomplete journal',async()=>{
  for(const kind of ['symlink','mode','incomplete'] as const)await fixture(async(root,parent,dir)=>{
    if(kind==='symlink')await symlink(join(root,'.smm-linkedin-personal'),parent);
    if(kind==='mode'){await mkdir(parent,{mode:0o755});await chmod(parent,0o755);}
    if(kind==='incomplete'){await mkdir(parent,{mode:0o700});await mkdir(dir,{mode:0o700});}
    await assert.rejects(prepareOwnerAssetPilot(root,clock));
    await assert.rejects(inspectOwnerAssetPilot(root));
  });
});
