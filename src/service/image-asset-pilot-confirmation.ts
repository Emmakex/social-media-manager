// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Owner-only candidate; explicit transport and interactive confirmation required.
// No MCP registration, default fetch, post, readiness, reset or retry.
import { createHash } from 'node:crypto';
import { prepareOwnerAssetPilot,inspectOwnerAssetPilot } from './image-asset-pilot-preflight.ts';
import { runLinkedInAssetPilotCandidate,runLinkedInIssuedCapabilityOwnerCandidate } from '../providers/linkedin-image-asset-pilot.ts';
import type { AssetPilotSlot } from '../storage/image-asset-pilot-journal.ts';

export async function runConfirmedOwnerAssetPilot(input:Readonly<{
  root:string;sourceCommit:string;runtimeSha256:string;slot?:AssetPilotSlot;
}>,confirm:(review:Readonly<{
  sourceCommit:string;runtimeSha256:string;imageSha256:string;version:string;
  expiresAt:number;confirmation:string;
}>)=>Promise<string>,makeTransport:()=>typeof fetch,now=Date.now){
  if(!/^[a-f0-9]{40}$/.test(input.sourceCommit)||
    !/^[a-f0-9]{64}$/.test(input.runtimeSha256))throw Error('review pins required');
  if(input.slot==='issued-04')throw Error('issued slot requires dedicated confirmation');
  return confirmOwner(input,confirm,now,local=>runLinkedInAssetPilotCandidate({root:input.root,expiresAt:local.expiresAt,confirmedHash:local.hash,slot:input.slot},makeTransport(),now));
}
export async function runConfirmedIssuedOwnerAssetPilot(input:Readonly<{root:string;sourceCommit:string;runtimeSha256:string}>,confirm:Parameters<typeof runConfirmedOwnerAssetPilot>[1]){
  return confirmOwner({...input,slot:'issued-04'},confirm,Date.now,local=>runLinkedInIssuedCapabilityOwnerCandidate({root:input.root,expiresAt:local.expiresAt,confirmedHash:local.hash,slot:'issued-04'}));
}
async function confirmOwner(input:Parameters<typeof runConfirmedOwnerAssetPilot>[0],confirm:Parameters<typeof runConfirmedOwnerAssetPilot>[1],now:()=>number,execute:(local:Awaited<ReturnType<typeof prepareOwnerAssetPilot>>)=>ReturnType<typeof runLinkedInAssetPilotCandidate>){
  if(!/^[a-f0-9]{40}$/.test(input.sourceCommit)||!/^[a-f0-9]{64}$/.test(input.runtimeSha256))throw Error('review pins required');
  const slot=input.slot??'original';
  const status=await inspectOwnerAssetPilot(input.root,slot);
  if(status.claimPresent)throw Error('existing claim must be preserved');
  const local=await prepareOwnerAssetPilot(input.root,now,slot);
  const reviewHash=createHash('sha256').update(JSON.stringify([
    'owner-asset-pilot-confirmation-v1',input.sourceCommit,input.runtimeSha256,local.hash,
    local.imageSha256,local.version,local.expiresAt
  ])).digest('hex');
  const review=Object.freeze({sourceCommit:input.sourceCommit,runtimeSha256:input.runtimeSha256,
    imageSha256:local.imageSha256,version:local.version,expiresAt:local.expiresAt,
    confirmation:(slot==='issued-04'?'ISSUED-04 UPLOAD ':slot==='compatibility-03'?'COMPATIBILITY-03 UPLOAD ':slot==='diagnostic-02'?'DIAGNOSTIC-02 UPLOAD ':'UPLOAD ')+reviewHash});
  const answer=await confirm(review);
  if(answer!==review.confirmation||now()>=local.expiresAt)throw Error('confirmation rejected or expired');
  // The provider candidate re-derives the binding, verifies the current
  // enrollment and acquires the exclusive durable claim before any request.
  return execute(local);
}
