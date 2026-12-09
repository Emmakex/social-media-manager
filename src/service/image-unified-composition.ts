// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Private composition only. No production listener, issuer grant or activation.
import { join } from 'node:path';
import { IMAGE_UNIFIED_ORIGIN,IMAGE_UNIFIED_RESOURCE,imageOwnerLinks } from '../runtime/image-unified-routing.ts';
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
import { createImageUnifiedOAuthPolicy } from '../auth/image-unified-oauth.ts';
import { buildUnifiedImageServer } from '../mcp/image-unified-tools.ts';
import { OwnerImageWeb } from '../runtime/owner-image-web.ts';
import { OwnerImageExecutionWeb } from '../runtime/owner-image-execution-web.ts';
import { readImageExecutionEpoch } from '../runtime/image-execution-gate.ts';
import { createGatewayMediaRuntime,MEDIA_ROOT } from '../runtime/media-runtime.ts';
import { retrieveChatGPTImage } from '../providers/chatgpt-image-download.ts';
import type { OwnerSessions } from '../runtime/owner-session.ts';
import type { ImageGrantPort } from '../storage/image-execution-grants.ts';
import type { ImageExecutionLedger } from '../storage/image-execution-ledger.ts';
type Dependencies=Readonly<{directory:string;vault:string;draftPort:ImageDraftPort;reviewPort:ImageReviewPort;
  grants:ImageGrantPort;ledger:ImageExecutionLedger;reviewSessions:OwnerSessions;executionSessions:OwnerSessions;
  oauthConfig:Parameters<typeof createImageUnifiedOAuthPolicy>[0];oauthDependencies:Parameters<typeof createImageUnifiedOAuthPolicy>[1]}>;
export async function createUnifiedImageComposition(d:Dependencies){
  if(d.reviewSessions===d.executionSessions)throw Error('independent owner sessions required');
  if(d.oauthConfig.resource!==IMAGE_UNIFIED_RESOURCE)throw Error('dedicated multimedia resource required');
  const policy=createImageUnifiedOAuthPolicy(d.oauthConfig,d.oauthDependencies);
  const resolveAccount=async()=>(await readOwnerEnrollment(d.vault)).accountId;
  const root=join(d.directory,MEDIA_ROOT),store=new QuotaImageStore(root,await PrivateImageStore.connect(root),DEFAULT_MEDIA_QUOTA);
  const assets=Object.freeze({read:(w:string,id:string)=>store.read(w,id)});
  const drafts=new ImageDraftStore(d.draftPort),reviews=new ImageReviewLedger(d.reviewPort);
  const readPlan=(w:string,id:string,p:string)=>drafts.read(w,id,p);
  const draftService=new LinkedInImageDraftService({drafts,assets,resolveAccount});
  const owner=new OwnerImageApprovalService({sessions:d.reviewSessions,readPlan,assets,ledger:reviews,resolveAccount});
  const authority=createOwnerImageExecutionAuthority({sessions:d.executionSessions,readPlan,assets,reviews:d.reviewPort,
    grants:d.grants,resolveAccount,readActiveEpoch:()=>readImageExecutionEpoch(d.directory)});
  const reviewWeb=new OwnerImageWeb(d.reviewSessions,owner,IMAGE_UNIFIED_ORIGIN);
  const executionWeb=new OwnerImageExecutionWeb(d.executionSessions,authority,IMAGE_UNIFIED_ORIGIN);
  const media=await createGatewayMediaRuntime(d.directory,retrieveChatGPTImage);
  let closed=false;
  return Object.freeze({
    metadata:policy.metadata,metadataUrl:policy.metadataUrl,authorize:policy.authorize,
    async createServer(header:string|undefined,isActive:()=>boolean=()=>true){
      if(closed||!isActive()||!(await policy.authorize(header)).ok||!isActive())throw Error('unified authorization denied');
      return buildUnifiedImageServer({
        authorize:async()=>{
          if(closed||!isActive())throw Error('unified runtime closed');
          const a=await policy.authorize(header);if(!a.ok||!isActive())throw Error('unified authorization denied');
          return {context:a.context,scopes:a.scopes};
        },
        review:{drafts:{
          async create(c,text,assetId){const v=await draftService.create(c,text,assetId);return {...v,reviewUrl:imageOwnerLinks(v.draftId,v.planId).reviewUrl};},
          async preview(c,draftId,planId){const v=await draftService.preview(c,draftId,planId);return {...v,reviewUrl:imageOwnerLinks(v.draftId,v.planId).reviewUrl};}
        },reviews:{async receipt(c,draftId,planId){const v=await owner.receipt(c,draftId,planId);
          return {...v,executionReviewUrl:imageOwnerLinks(draftId,planId).executionReviewUrl};}}},
        execution:{ledger:d.ledger,apply:(q,authorize)=>createApprovedImageExecution({
          ledger:d.ledger,resolveAuthorizedSnapshot:authority.resolver(authorize),
          readEnrollment:()=>readOwnerEnrollment(d.vault),sessionFactory:createApprovedImageHttpsSession}).apply(q)},
        ingest:(args,authorize)=>media.ingest(args,authorize),
        mediaChallenge:'Bearer resource_metadata="'+policy.metadataUrl+'", error="insufficient_scope", scope="social:media:ingest"'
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
