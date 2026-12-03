// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,rm,readFile,writeFile,stat } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { preparePilot,readPilot,executePilot } from '../src/service/linkedin-owner-pilot.ts';
const account='linkedin-personal:'+'a'.repeat(64),now=()=>1700000000000;
async function fixture(fn:(dir:string)=>Promise<void>){const root=await mkdtemp(join(tmpdir(),'smm-pilot-'));try{await fn(join(root,'pilot'));}finally{await rm(root,{recursive:true,force:true});}}
test('pilot preview is local, exact, private and cannot be overwritten',async()=>fixture(async dir=>{
  const p=await preparePilot(dir,account,'Synthetic\ntext',now);
  assert.deepEqual(await readPilot(dir),p);
  assert.equal((await stat(dir)).mode&0o777,0o700);assert.equal((await stat(join(dir,'plan.json'))).mode&0o777,0o600);
  await assert.rejects(preparePilot(dir,account,'different',now));
}));
test('approval hash, account, expiry and tampered content fail without submission',async()=>fixture(async dir=>{
  const p=await preparePilot(dir,account,'Synthetic',now);let n=0;const submit=async()=>{n++;return {state:'failed' as const};};
  await assert.rejects(executePilot(dir,'bad',account,submit,now));
  await assert.rejects(executePilot(dir,p.hash,'other',submit,now));
  await assert.rejects(executePilot(dir,p.hash,account,submit,()=>p.expiresAt));
  await writeFile(join(dir,'plan.json'),JSON.stringify({...p,text:'tampered'}));
  await assert.rejects(executePilot(dir,p.hash,account,submit,now));assert.equal(n,0);
}));
test('concurrent owner pilot claims only send once and persist provider receipt',async()=>fixture(async dir=>{
  const p=await preparePilot(dir,account,'Synthetic',now);let n=0;
  const submit=async()=>{n++;const claim=JSON.parse(await readFile(join(dir,'claim.json'),'utf8'));assert.equal(claim.hash,p.hash);return {state:'accepted' as const,providerId:'urn:li:ugcPost:123'};};
  const r=await Promise.allSettled([executePilot(dir,p.hash,account,submit,now),executePilot(dir,p.hash,account,submit,now)]);
  assert.equal(r.filter(x=>x.status==='fulfilled').length,1);assert.equal(n,1);
  const receipt=JSON.parse(await readFile(join(dir,'receipt.json'),'utf8'));assert.equal(receipt.providerId,'urn:li:ugcPost:123');assert.equal(receipt.verified,false);
  await assert.rejects(executePilot(dir,p.hash,account,submit,now));assert.equal(n,1);
}));
test('ambiguous outcome retains permanent claim and prevents retry',async()=>fixture(async dir=>{
  const p=await preparePilot(dir,account,'Synthetic',now);let n=0;const submit=async()=>{n++;throw Error('timeout');};
  assert.equal((await executePilot(dir,p.hash,account,submit,now)).state,'unknown');
  await assert.rejects(executePilot(dir,p.hash,account,submit,now));assert.equal(n,1);
}));
