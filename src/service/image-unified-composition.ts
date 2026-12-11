// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Private composition only. No production listener, issuer grant or activation.
import { join } from 'node:path';
import { IMAGE_UNIFIED_ORIGIN,imageOwnerLinks } from '../runtime/image-unified-routing.ts';
import { PrivateImageStore } from '../storage/private-image-store.ts';
import { QuotaImageStore,DEFAULT_MEDIA_QUOTA } from '../storage/quota-image-store.ts';
import { ImageDraftStore,type ImageDraftPort } from '../storage/image-draft-storage.ts';
import { ImageReviewLedger,type ImageReviewPort } from '../storage/image-review-ledger.ts';
import { LinkedInImageDraftService } from './linkedin-image-drafts.ts';
import { OwnerImageApprovalService } from './owner-image-approval.ts';
import { createOwnerImageExecutionAuthority } from './owner-image-execution-authority.ts';
import { createApprovedImageExecution } from './approved-image-execution.ts';
import { createApprovedImageHttpsSession } from '../providers/linkedin-image-asset-https.ts';
import { readOwnerEnrollment } from '../providers/linkedin-enrollment-reader.ts';
import { registerUnifiedImageTools } from '../mcp/image-unified-tools.ts';
import { OwnerImageWeb } from '../runtime/owner-image-web.ts';
import { OwnerImageExecutionWeb } from '../runtime/owner-image-execution-web.ts';
import { createRoutineMediaAuthority } from '../runtime/routine-media-policy.ts';
import { createGatewayMediaRuntime,MEDIA_ROOT } from '../runtime/media-runtime.ts';
import { retrieveChatGPTImage } from '../providers/chatgpt-image-download.ts';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { ImageExecutionAccess } from './owner-image-execution-authority.ts';
import type { OwnerSessionPort } from '../runtime/owner-session.ts';
import type { ImageGrantPort } from '../storage/image-execution-grants.ts';
import type { ImageExecutionLedger } from '../storage/image-execution-ledger.ts';
type Dependencies=Readonly<{directory:string;vault:string;draftPort:ImageDraftPort;reviewPort:ImageReviewPort;
  grants:ImageGrantPort;ledger:ImageExecutionLedger;reviewSessions:OwnerSessionPort;executionSessions:OwnerSessionPort;sharedOwnerSession?:boolean;
  metadataUrl:string}>;
export async function createUnifiedImageComposition(d:Dependencies){
  if(d.reviewSessions===d.executionSessions)throw Error('distinct action-scoped session ports required');
  if(d.metadataUrl!==IMAGE_UNIFIED_ORIGIN+'/.well-known/oauth-protected-resource/mcp')throw Error('existing resource required');
  const resolveAccount=async()=>(await readOwnerEnrollment(d.vault)).accountId;
  const root=join(d.directory,MEDIA_ROOT),store=new QuotaImageStore(root,await PrivateImageStore.connect(root),DEFAULT_MEDIA_QUOTA);
  const assets=Object.freeze({read:(w:string,id:string)=>store.read(w,id)});
  const drafts=new ImageDraftStore(d.draftPort),reviews=new ImageReviewLedger(d.reviewPort);
  const readPlan=(w:string,id:string,p:string)=>drafts.read(w,id,p);
  const draftService=new LinkedInImageDraftService({drafts,assets,resolveAccount});
  const owner=new OwnerImageApprovalService({sessions:d.reviewSessions,readPlan,assets,ledger:reviews,resolveAccount});
  const routine=createRoutineMediaAuthority(d.directory);
  const authority=createOwnerImageExecutionAuthority({sessions:d.executionSessions,readPlan,assets,reviews:d.reviewPort,
    grants:d.grants,resolveAccount,readActiveEpoch:routine.executionEpoch});
  const reviewWeb=new OwnerImageWeb(d.reviewSessions,owner,IMAGE_UNIFIED_ORIGIN,d.sharedOwnerSession===true);
  const executionWeb=new OwnerImageExecutionWeb(d.executionSessions,authority,IMAGE_UNIFIED_ORIGIN,d.sharedOwnerSession===true);
  const media=await createGatewayMediaRuntime(d.directory,retrieveChatGPTImage,routine.ingestion);
  let closed=false;
  return Object.freeze({
    register(server:McpServer,authorize:()=>Promise<ImageExecutionAccess>){
      if(closed)throw Error('multimedia module closed');
      registerUnifiedImageTools(server,{
        authorize:async()=>{if(closed)throw Error('multimedia module closed');const a=await authorize();if(closed)throw Error('multimedia module closed');return a;},
        review:{drafts:{
          async create(c,text,assetId){const v=await draftService.create(c,text,assetId);return {...v,reviewUrl:imageOwnerLinks(v.draftId,v.planId).reviewUrl};},
          async preview(c,draftId,planId){const v=await draftService.preview(c,draftId,planId);return {...v,reviewUrl:imageOwnerLinks(v.draftId,v.planId).reviewUrl};}
        },reviews:{async receipt(c,draftId,planId){const v=await owner.receipt(c,draftId,planId);
          return {...v,executionReviewUrl:imageOwnerLinks(draftId,planId).executionReviewUrl};}}},
        execution:{ledger:d.ledger,apply:(q,authorize)=>createApprovedImageExecution({
          ledger:d.ledger,resolveAuthorizedSnapshot:authority.resolver(authorize),
          readEnrollment:()=>readOwnerEnrollment(d.vault),sessionFactory:createApprovedImageHttpsSession}).apply(q)},
        ingest:(args,authorize)=>media.ingest(args,authorize),
        mediaChallenge:'Bearer resource_metadata="'+d.metadataUrl+'", error="insufficient_scope", scope="social:media:ingest"'
      });
    },
    async ownerWeb(request:Parameters<OwnerImageWeb['handle']>[0]){
      if(closed)throw Error('unified runtime closed');
      const path=request.url.split('?')[0];
      if(['/owner/image/execution-review','/owner/image/execution-login','/owner/image/authorize-execution'].includes(path))return executionWeb.handle(request);
      return reviewWeb.handle(request);
    },
    async close(){closed=true;await media.close();}
  });
}
