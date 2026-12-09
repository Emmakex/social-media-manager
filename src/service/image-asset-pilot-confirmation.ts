// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Owner-only candidate; explicit transport and interactive confirmation required.
// No MCP registration, default fetch, post, readiness, reset or retry.
import { createHash } from 'node:crypto';
import { prepareOwnerAssetPilot,inspectOwnerAssetPilot } from './image-asset-pilot-preflight.ts';
import { runLinkedInAssetPilotCandidate } from '../providers/linkedin-image-asset-pilot.ts';

export async function runConfirmedOwnerAssetPilot(input:Readonly<{
  root:string;sourceCommit:string;runtimeSha256:string;
}>,confirm:(review:Readonly<{
  sourceCommit:string;runtimeSha256:string;imageSha256:string;version:string;
  expiresAt:number;confirmation:string;
}>)=>Promise<string>,makeTransport:()=>typeof fetch,now=Date.now){
  if(!/^[a-f0-9]{40}$/.test(input.sourceCommit)||
    !/^[a-f0-9]{64}$/.test(input.runtimeSha256))throw Error('review pins required');
  const status=await inspectOwnerAssetPilot(input.root);
  if(status.claimPresent)throw Error('existing claim must be preserved');
  const local=await prepareOwnerAssetPilot(input.root,now);
  const reviewHash=createHash('sha256').update(JSON.stringify([
    'owner-asset-pilot-confirmation-v1',input.sourceCommit,input.runtimeSha256,local.hash,
    local.imageSha256,local.version,local.expiresAt
  ])).digest('hex');
  const review=Object.freeze({sourceCommit:input.sourceCommit,runtimeSha256:input.runtimeSha256,
    imageSha256:local.imageSha256,version:local.version,expiresAt:local.expiresAt,
    confirmation:'UPLOAD '+reviewHash});
  const answer=await confirm(review);
  if(answer!==review.confirmation||now()>=local.expiresAt)throw Error('confirmation rejected or expired');
  // The provider candidate re-derives the binding, verifies the current
  // enrollment and acquires the exclusive durable claim before any request.
  return runLinkedInAssetPilotCandidate({root:input.root,expiresAt:local.expiresAt,
    confirmedHash:local.hash},makeTransport(),now);
}
