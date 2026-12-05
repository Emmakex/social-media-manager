// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Offline composition only. No public route, OAuth grants, provider credentials or submission.
import { PrivateImageStore } from '../storage/private-image-store.ts';
import { QuotaImageStore, DEFAULT_MEDIA_QUOTA } from '../storage/quota-image-store.ts';
import { ImageDraftStore, type ImageDraftPort } from '../storage/image-draft-storage.ts';
import { ImageReviewLedger, type ImageReviewPort } from '../storage/image-review-ledger.ts';
import { LinkedInImageDraftService } from './linkedin-image-drafts.ts';
import { OwnerImageApprovalService } from './owner-image-approval.ts';
import { buildImageReviewServer } from '../mcp/image-review-tools.ts';
import type { OwnerSessions } from '../runtime/owner-session.ts';
import type { Context } from './publication-service.ts';

type Access=Readonly<{context:Context;scopes:readonly string[]}>;
type Dependencies=Readonly<{
  root:string;
  draftPort:ImageDraftPort;
  reviewPort:ImageReviewPort;
  sessions:Pick<OwnerSessions,'authenticated'|'issue'|'consume'>;
  resolveAccount:()=>Promise<string>;
  now?:()=>number;
}>;

export async function createOfflineImageReview(d:Dependencies){
  const now=d.now??Date.now;
  const base=await PrivateImageStore.connect(d.root,now);
  // All reads use the same on-disk exclusive lock as ingestion and maintenance.
  // Never expose the raw store or its write methods to a review server.
  const quota=new QuotaImageStore(d.root,base,DEFAULT_MEDIA_QUOTA,now);
  const assets=Object.freeze({read:(w:string,id:string)=>quota.read(w,id)});
  const drafts=new ImageDraftStore(d.draftPort,now);
  const ledger=new ImageReviewLedger(d.reviewPort);
  const service=new LinkedInImageDraftService({drafts,assets,resolveAccount:d.resolveAccount,now});
  const owner=new OwnerImageApprovalService({
    sessions:d.sessions,readPlan:(w,id,plan)=>drafts.read(w,id,plan),
    assets,ledger,resolveAccount:d.resolveAccount,now
  });
  const createServer=(authorize:()=>Promise<Access>)=>buildImageReviewServer({
    drafts:service,reviews:owner,authorize:async()=>{
      const a=await authorize();
      // This review-only boundary deliberately accepts read or read+draft,
      // never ingest, apply, mixed or duplicated scopes.
      if(a.context.actorId!=='smm-owner'||a.context.workspaceId!=='smm-owner-workspace'||
        a.context.channel!=='mcp'||!Array.isArray(a.scopes)||!a.scopes.includes('social:read')||
        new Set(a.scopes).size!==a.scopes.length||
        a.scopes.some(s=>s!=='social:read'&&s!=='social:draft'))throw Error('forbidden image review');
      return {context:Object.freeze({actorId:a.context.actorId,workspaceId:a.context.workspaceId,
        channel:a.context.channel}),scopes:Object.freeze([...a.scopes])};
    }
  });
  // Owner operations remain separate from the SDK and require an independent session.
  // Durable receipt is review evidence only, never execution eligibility.
  return Object.freeze({
    createServer,
    review:(...args:Parameters<OwnerImageApprovalService['review']>)=>owner.review(...args),
    approve:(...args:Parameters<OwnerImageApprovalService['approve']>)=>owner.approve(...args),
  });
}
