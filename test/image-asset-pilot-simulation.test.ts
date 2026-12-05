// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Closed local simulation against real private filesystem. No provider traffic.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,chmod,readdir,readFile,rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { prepareAssetOnlySimulation,simulateAssetOnlyPilot,type AssetPilotScenario } from '../src/service/image-asset-pilot-simulation.ts';
import { inspectAssetPilotJournal } from '../src/storage/image-asset-pilot-journal.ts';

const now=1700000000000,expiresAt=now+120000,clock=()=>now;
const b=prepareAssetOnlySimulation(expiresAt,now);
const image='urn:li:image:CI_ASSET_ONLY_1';
async function fixture(fn:(dir:string)=>Promise<void>){
  const root=await mkdtemp(join(tmpdir(),'smm-asset-only-sim-'));
  try{await chmod(root,0o700);await fn(join(root,'image-asset-pilot'));}
  finally{await rm(root,{recursive:true,force:true});}
}
const run=(dir:string,scenario:AssetPilotScenario='success')=>simulateAssetOnlyPilot({
  dir,expiresAt,confirmedHash:b.hash,scenario,now:clock
});
async function checkJournal(dir:string){
  const names=await readdir(dir);
  for(const name of names){
    const value=await readFile(join(dir,name),'utf8');
    assert.ok(!/https:|uploadUrl|accessToken|Bearer |altText|Synthetic asset-only fixture/.test(value));
  }
}
test('asset-only simulation uses exact REST contract and persists upload without asserting readiness',async()=>fixture(async dir=>{
  const r=await run(dir);
  assert.deepEqual(r,{hash:b.hash,stage:'outcome',image,state:'uploaded-unverified',
    readinessVerified:false,publicationEnabled:false,reconciliationRequired:true,retryAllowed:false,
    simulationOnly:true,journalConfirmed:true,mockOperations:['initialize','upload']});
  assert.equal((await inspectAssetPilotJournal(dir)).state,'uploaded-unverified');
  assert.equal((await inspectAssetPilotJournal(dir)).image,image);
  assert.equal((await readdir(dir)).length,5);
  await checkJournal(dir);
  await assert.rejects(run(dir));
}));
test('asset-only simulation stops at rejected or uncertain operations and retains known orphan ID',async()=>{
  const cases=[
    ['initialize-rejected','failed',null,['initialize'],false],
    ['initialize-unknown','unknown',null,['initialize'],true],
    ['initialize-malformed','unknown',null,['initialize'],true],
    ['invalid-destination','unknown',image,['initialize'],true],
    ['expired-destination','unknown',image,['initialize'],true],
    ['upload-rejected','failed',image,['initialize','upload'],true],
    ['upload-unknown','unknown',image,['initialize','upload'],true],
    ['upload-unexpected-status','unknown',image,['initialize','upload'],true]
  ] as const;
  for(const [scenario,state,id,ops,reconcile] of cases)await fixture(async dir=>{
    const r=await run(dir,scenario);
    assert.equal(r.state,state,scenario);assert.equal(r.image,id,scenario);
    assert.deepEqual(r.mockOperations,ops,scenario);
    assert.equal(r.journalConfirmed,true,scenario);
    assert.equal(r.reconciliationRequired,reconcile,scenario);
    assert.equal(r.readinessVerified,false);assert.equal(r.publicationEnabled,false);
    assert.equal(r.retryAllowed,false);
    const persisted=await inspectAssetPilotJournal(dir);
    assert.equal(persisted.state,state);assert.equal(persisted.image,id);
    await checkJournal(dir);
    await assert.rejects(run(dir,scenario));
  });
});
test('asset-only simulation rejects wrong or expired confirmation and allows one concurrent execution',async()=>fixture(async dir=>{
  await assert.rejects(simulateAssetOnlyPilot({dir,expiresAt,confirmedHash:'f'.repeat(64),now:clock}));
  await assert.rejects(simulateAssetOnlyPilot({dir,expiresAt,confirmedHash:b.hash,now:()=>expiresAt}));
  assert.throws(()=>prepareAssetOnlySimulation(now+900001,now));
  const results=await Promise.allSettled([run(dir),run(dir)]);
  assert.equal(results.filter(x=>x.status==='fulfilled').length,1);
  const win=results.find(x=>x.status==='fulfilled');assert.ok(win);
  assert.deepEqual(win.value.mockOperations,['initialize','upload']);
  assert.equal(win.value.state,'uploaded-unverified');
  assert.equal((await inspectAssetPilotJournal(dir)).retryAllowed,false);
}));
