// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Unmounted upload-only executor. No browser/session bypass, no arbitrary
// destination, no provider post, no automatic retry. Caller must register
// an explicitly authorized bounded worker, not a long-running HTTP handler.
import { join } from 'node:path';
import { assertCurrentUploadPlan,parseVideoUploadGrant,uploadApprovalHash } from '../core/video-upload-approval.ts';
import { requireUploadMcpOwner } from '../service/video-upload-approval-service.ts';
import { createVideoUploadGrantStore,type VideoUploadGrantStore } from '../storage/video-upload-grant-store.ts';
import { claimVideoUploadAttemptCandidate } from './video-upload-attempt-journal.ts';
import { requestInstalledVideoPreviewCandidate } from './video-preview-transport-candidate.ts';
import { readOwnerEnrollment } from '../providers/linkedin-enrollment-reader.ts';
import { verifyLinkedInMember } from '../providers/linkedin-identity.ts';
import { createVideoIdentityHttpsTransportCandidate,createVideoUploadHttpsTransportCandidate } from '../providers/linkedin-video-upload-https.ts';
import { createBrokerVideoUploadSequenceCandidate,videoUploadReviewHashCandidate } from '../providers/linkedin-video-upload-sequence.ts';
import type { Context } from '../service/publication-service.ts';
type Access=Readonly<{context:Context;scopes:readonly string[]}>;
type Enrollment=Awaited<ReturnType<typeof readOwnerEnrollment>>;
type Deps=Readonly<{store:VideoUploadGrantStore;readEnrollment:()=>Promise<Enrollment>;resolveAccount:()=>Promise<string>;
  verify:(e:Enrollment,s:AbortSignal)=>Promise<{subject:string;expiresAt:number}>;
  claim:typeof claimVideoUploadAttemptCandidate;root:string;read:typeof requestInstalledVideoPreviewCandidate;
  transport:typeof createVideoUploadHttpsTransportCandidate;now?:()=>number}>;
function deny():never{throw Error('video upload stopped; inspect durable journal before continuing');}
export function createApprovedVideoUploadExecutor(d:Deps){
  const now=d.now??Date.now;let busy=false;
  return async(id:string,hash:string,authorize:()=>Promise<Access>,outer:AbortSignal)=>{
    if(busy||outer.aborted)deny();busy=true;
    try{
      requireUploadMcpOwner(await authorize());
      const g=parseVideoUploadGrant(await d.store.readGrant(id)),p=assertCurrentUploadPlan(g.plan,now());
      if(g.plan.planId!==id||g.hash!==hash||g.approvedAt>now())deny();
      const signal=AbortSignal.any([outer,AbortSignal.timeout(Math.max(1,p.expiresAt-now()))]);
      const e=await d.readEnrollment();
      if(e.accountId!==p.accountId||'urn:li:person:'+e.subject!==p.owner||e.expiresAt*1000<p.expiresAt+60000)deny();
      const check=async()=>{
        if(signal.aborted||now()>=p.expiresAt)deny();
        requireUploadMcpOwner(await authorize());
        const current=parseVideoUploadGrant(await d.store.readGrant(id)),i=await d.readEnrollment();
        if(JSON.stringify(current)!==JSON.stringify(g)||uploadApprovalHash(current.plan)!==hash||
          i.accountId!==e.accountId||i.subject!==e.subject||i.expiresAt!==e.expiresAt||
          i.credentials.clientId!==e.credentials.clientId||i.credentials.clientSecret!==e.credentials.clientSecret||
          i.credentials.accessToken!==e.credentials.accessToken||await d.resolveAccount()!==e.accountId||signal.aborted||now()>=p.expiresAt)deny();
      };
      await check();
      const m=await d.verify(e,signal);if(m.subject!==e.subject||m.expiresAt!==e.expiresAt)deny();
      await check();
      const plan={owner:p.owner,sha256:p.sha256,byteLength:p.byteLength,expiresAt:p.expiresAt},planHash=videoUploadReviewHashCandidate(plan);
      const journal=await d.claim(d.root,{...plan,planHash},now);
      try{
        const transport=d.transport(plan,e.credentials.accessToken,signal);
        const sequence=createBrokerVideoUploadSequenceCandidate(d.read,plan,planHash,{exchange:transport,checkpoint:journal.checkpoint,authorize:check,signal,now});
        const v=await sequence.run();
        return Object.freeze({state:v.state,parts:v.parts,byteLength:v.byteLength,publicationEnabled:false as const,retryAllowed:false as const});
      }finally{await journal.close();}
    }catch{deny();}finally{busy=false;}
  };
}
export function createInstalledApprovedVideoUploadExecutor(resolveAccount:()=>Promise<string>){
  const home='/home/ubuntu',root=join(home,'.smm-linkedin-video-attempts');
  return createApprovedVideoUploadExecutor({root,store:createVideoUploadGrantStore(root),resolveAccount,
    readEnrollment:()=>readOwnerEnrollment(join(home,'.smm-linkedin-personal')),
    verify:(e,s)=>verifyLinkedInMember(e.credentials,createVideoIdentityHttpsTransportCandidate(e.credentials,s)),
    claim:claimVideoUploadAttemptCandidate,read:requestInstalledVideoPreviewCandidate,transport:createVideoUploadHttpsTransportCandidate});
}
