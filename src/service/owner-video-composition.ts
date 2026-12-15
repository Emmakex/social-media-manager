// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Owner review and draft composition. No video upload or provider submission.
import { createInstalledVideoPublication } from '../runtime/video-publication-installed.ts';
import { createInstalledVideoCleanup } from '../runtime/video-cleanup-installed.ts';
import { createVideoOperationGate } from './video-operation-gate.ts';
import type { VideoCleanupService } from './video-cleanup-service.ts';
import type { VideoReceiveService } from './video-receive-service.ts';
import type { VideoPublication,VideoPublicationGate } from './video-publication.ts';
import { join } from 'node:path';
import { createVideoUploadApprovalService } from './video-upload-approval-service.ts';
import { createVideoUploadJobs } from './video-upload-jobs.ts';
import { createVideoUploadGrantStore } from '../storage/video-upload-grant-store.ts';
import { createInstalledApprovedVideoUploadExecutor } from '../runtime/video-approved-upload.ts';
import { createVideoDraftCandidate } from './video-draft-candidate.ts';
import { OwnerVideoReviewService } from './owner-video-review.ts';
import { OwnerVideoWeb } from '../runtime/owner-video-web.ts';
import { OwnerVideoPreviewCandidate } from '../runtime/owner-video-preview-candidate.ts';
import { requestInstalledVideoPreviewCandidate } from '../runtime/video-preview-transport-candidate.ts';
import { readUploadedVideoReceipt } from '../runtime/video-owner-readiness.ts';
import { readOwnerEnrollment } from '../providers/linkedin-enrollment-reader.ts';
import { scopedOwnerSession,type OwnerSessions } from '../runtime/owner-session.ts';
import { VideoDraftStore,type VideoDraftPort } from '../storage/video-draft-storage.ts';
import { VideoReviewLedger,type VideoReviewPort } from '../storage/video-review-ledger.ts';
type Descriptor=Readonly<{sha256:string;byteLength:number}>;
type Identity=Readonly<{accountId:string;owner:string}>;
type Receipt=Readonly<Descriptor & {owner:string;video:string;parts:number}>;
type Read=(d:Descriptor,first:number,last:number,signal:AbortSignal)=>Promise<Buffer>;
type Dependencies=Readonly<{sessions:OwnerSessions;draftPort:VideoDraftPort;reviewPort:VideoReviewPort;
  resolveIdentity:()=>Promise<Identity>;readUploadedReceipt:(owner:string,d:Descriptor)=>Promise<Receipt>;
  readRange:Read;now?:()=>number;upload?:ReturnType<typeof createVideoUploadApprovalService>;publication?:VideoPublication;receive?:VideoReceiveService;cleanup?:VideoCleanupService}>;
export function createOwnerVideoReviewComposition(d:Dependencies){
  const sessions=scopedOwnerSession(d.sessions,'video-review');
  const drafts=new VideoDraftStore(d.draftPort,d.now),reviews=new VideoReviewLedger(d.reviewPort);
  const service=new OwnerVideoReviewService({sessions,now:d.now,
    readPlan:(w,id,p)=>drafts.read(w,id,p),resolveIdentity:d.resolveIdentity,readUploadedReceipt:d.readUploadedReceipt,
    recordReview:e=>reviews.record(e)});
  const preview=new OwnerVideoPreviewCandidate(d.publication??service,d.readRange);
  const web=new OwnerVideoWeb(sessions,service,preview,d.upload?{service:d.upload,preview:new OwnerVideoPreviewCandidate(d.upload,d.readRange)}:undefined,d.publication,d.receive,d.cleanup);
  // Expose only browser handler, not creation, upload, readRange or execution.
  return Object.freeze({handle:web.handle.bind(web),publicationEnabled:false as const});
}
// Fixed production adapters. Enrollment is local and checked on each snapshot;
// this does not prove live provider availability and grants no execution.
export function createInstalledOwnerVideoReviewComposition(d:Readonly<{sessions:OwnerSessions;draftPort:VideoDraftPort;
  reviewPort:VideoReviewPort;resolveAccount:()=>Promise<string>;uploadEnabled?:boolean;publicationGate?:()=>Promise<VideoPublicationGate>;receive?:VideoReceiveService;cleanupRoot?:string}>){
  const home='/home/ubuntu',vault=join(home,'.smm-linkedin-personal');
  const deps:Dependencies={...d,
    resolveIdentity:async()=>{
      const e=await readOwnerEnrollment(vault);
      if(e.accountId!==await d.resolveAccount())throw Error('video account binding changed');
      return Object.freeze({accountId:e.accountId,owner:'urn:li:person:'+e.subject});
    },
    readUploadedReceipt:(owner,descriptor)=>readUploadedVideoReceipt(home,owner,descriptor),
    readRange:requestInstalledVideoPreviewCandidate};
  const operationGate=createVideoOperationGate();
  const cleanup=d.cleanupRoot?createInstalledVideoCleanup(d.cleanupRoot,scopedOwnerSession(d.sessions,'video-cleanup'),operationGate):undefined;
  const store=d.uploadEnabled?createVideoUploadGrantStore(join(home,'.smm-linkedin-video-attempts')):undefined;
  const upload=store?createVideoUploadApprovalService({store,sessions:scopedOwnerSession(d.sessions,'video-upload'),
    resolveIdentity:deps.resolveIdentity,read:deps.readRange}):undefined;
  const jobs=store?createVideoUploadJobs({store,resolveIdentity:deps.resolveIdentity,
    execute:createInstalledApprovedVideoUploadExecutor(d.resolveAccount),operationGate}):undefined;
  const drafts=new VideoDraftStore(d.draftPort);
  const publication=d.publicationGate?createInstalledVideoPublication({sessions:scopedOwnerSession(d.sessions,'video-publication'),
    readPlan:(w,id,p)=>drafts.read(w,id,p),resolveIdentity:deps.resolveIdentity,readUploadedReceipt:deps.readUploadedReceipt,gate:d.publicationGate,operationGate}):undefined;
  const web=createOwnerVideoReviewComposition({...deps,upload,publication,cleanup});
  return Object.freeze({...web,createDraft:createVideoDraftCandidate({...deps,drafts:new VideoDraftStore(d.draftPort)}),
    publicationTools:publication,
    cleanupTools:cleanup,
    uploadTools:upload&&jobs?Object.freeze({prepare:upload.prepare,jobs}):undefined,
    close:async()=>{await jobs?.close();}});
}
