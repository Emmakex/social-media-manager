// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Owner-side upload-only candidate. Source is a verified temporary handoff,
// never the broker's private directory. No MCP registration or public post.
import { createHash } from 'node:crypto';
import { lstat,realpath } from 'node:fs/promises';
import { join,resolve } from 'node:path';
import { readOwnerEnrollment } from '../providers/linkedin-enrollment-reader.ts';
import { verifyLinkedInMember } from '../providers/linkedin-identity.ts';
import { verifyValidatedVideoSourceCandidate } from './video-validated-ranges.ts';
import { claimVideoUploadAttemptCandidate } from './video-upload-attempt-journal.ts';
import { createVideoUploadSequenceCandidate,videoUploadReviewHashCandidate } from '../providers/linkedin-video-upload-sequence.ts';
import { createVideoIdentityHttpsTransportCandidate,createVideoUploadHttpsTransportCandidate } from '../providers/linkedin-video-upload-https.ts';
import { VIDEO_VERSION } from '../providers/linkedin-rest-video-contract.ts';
type Input=Readonly<{ownerRoot:string;sourceRoot:string;sha256:string;byteLength:number;expiresAt:number}>;
function deny():never{throw Error('owner video upload unavailable');}
async function privateDir(p:string){
  const s=await lstat(p);
  if(resolve(p)!==p||await realpath(p)!==p||!s.isDirectory()||s.uid!==process.getuid?.()||(s.mode&0o7777)!==0o700)deny();
}
async function prepare(input:Input,now:()=>number,signal?:AbortSignal){
  const i=Object.freeze({...input});
  if(!process.getuid?.()||process.getuid()===65534||!Number.isSafeInteger(i.expiresAt)||i.expiresAt<=now()||i.expiresAt-now()>900000||
    !/^[a-f0-9]{64}$/.test(i.sha256)||!Number.isSafeInteger(i.byteLength)||i.byteLength<16||i.byteLength>160*1024*1024)deny();
  const home=await lstat(i.ownerRoot);
  if(resolve(i.ownerRoot)!==i.ownerRoot||await realpath(i.ownerRoot)!==i.ownerRoot||!home.isDirectory()||home.uid!==process.getuid()||(home.mode&0o022)!==0)deny();
  // Source handoff lives outside home, never inside the credential directory.
  if(!/^\/run\/smm-vupload\.[A-Za-z0-9]{8}\/source$/.test(i.sourceRoot))deny();
  await privateDir(i.sourceRoot);
  const vault=join(i.ownerRoot,'.smm-linkedin-personal'),journalRoot=join(i.ownerRoot,'.smm-linkedin-video-attempts');
  await privateDir(journalRoot);
  const enrollment=await readOwnerEnrollment(vault,now);
  if(enrollment.expiresAt*1000<i.expiresAt+60000)deny();
  const plan=Object.freeze({owner:'urn:li:person:'+enrollment.subject,sha256:i.sha256,byteLength:i.byteLength,expiresAt:i.expiresAt});
  const planHash=videoUploadReviewHashCandidate(plan);
  await verifyValidatedVideoSourceCandidate(i.sourceRoot,plan,now,signal);
  const reviewHash=createHash('sha256').update(JSON.stringify(['owner-video-upload-only-v1',enrollment.accountId,planHash,VIDEO_VERSION])).digest('hex');
  return {i,vault,journalRoot,enrollment,plan,planHash,reviewHash};
}
// Local review never sends a network request or opens an attempt journal.
export async function prepareOwnerVideoUploadCandidate(input:Input){
  const p=await prepare(input,Date.now);
  return Object.freeze({reviewHash:p.reviewHash,sha256:p.plan.sha256,byteLength:p.plan.byteLength,expiresAt:p.plan.expiresAt,
    provider:'linkedin',accountType:'personal',purpose:'upload-only',publicationEnabled:false});
}
// Unmounted. Trusted operator wrapper must provision handoff, hold real broker
// flock and maintenance lock and obtain explicit independent review hash.
// Do not use from gateway or expose to MCP.
export async function runOwnerVideoUploadCandidate(input:Input,confirmedHash:string,signal:AbortSignal){
  const p=await prepare(input,Date.now,signal);
  if(signal.aborted||confirmedHash!==p.reviewHash)deny();
  const expected=p.enrollment;
  const authorize=async()=>{
    if(signal.aborted||Date.now()>=p.plan.expiresAt)deny();
    const e=await readOwnerEnrollment(p.vault);
    if(e.accountId!==expected.accountId||e.subject!==expected.subject||e.expiresAt!==expected.expiresAt||
      e.credentials.clientId!==expected.credentials.clientId||e.credentials.clientSecret!==expected.credentials.clientSecret||
      e.credentials.accessToken!==expected.credentials.accessToken)deny();
  };
  await authorize();
  const member=await verifyLinkedInMember(expected.credentials,createVideoIdentityHttpsTransportCandidate(expected.credentials,signal));
  if(member.subject!==expected.subject||member.expiresAt!==expected.expiresAt)deny();
  await authorize();
  const journal=await claimVideoUploadAttemptCandidate(p.journalRoot,{...p.plan,planHash:p.planHash});
  try{
    const transport=createVideoUploadHttpsTransportCandidate(p.plan,expected.credentials.accessToken,signal);
    const sequence=createVideoUploadSequenceCandidate(p.i.sourceRoot,p.plan,p.planHash,{exchange:transport,checkpoint:journal.checkpoint,authorize,signal});
    const result=await sequence.run();
    return Object.freeze({state:result.state,parts:result.parts,byteLength:result.byteLength,publicationEnabled:false});
  }finally{await journal.close();}
}
