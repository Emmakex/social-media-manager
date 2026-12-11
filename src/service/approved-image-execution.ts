// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Unmounted coordinator. Trusted resolver is NOT an MCP payload or a grant issuer.
// Production must resolve current authenticated owner, active epoch, private
// immutable plan/review/grant and normalized bytes at every checkpoint.
import { setTimeout as delay } from 'node:timers/promises';
import { MAX_IMAGE_READINESS_CHECKS,IMAGE_READINESS_INTERVAL_MS } from '../core/image-readiness-policy.ts';
import { parseImagePlan,assertApprovedImagePlan,imagePlanHash,type ImagePlan } from '../core/linkedin-image-plan.ts';
import { readOwnerEnrollment } from '../providers/linkedin-enrollment-reader.ts';
import { createApprovedImageHttpsSession } from '../providers/linkedin-image-asset-https.ts';
import { ImageExecutionLedger,type ImageExecutionGrant,type ImageExecutionRecord,type ImageExecutionStage } from '../storage/image-execution-ledger.ts';
import type { ImageReviewRecord } from '../storage/image-review-ledger.ts';

const workspace='smm-owner-workspace';
const uuid=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(v);
type Request=Readonly<{draftId:string;planId:string;hash:string}>;
type Snapshot=Readonly<{plan:ImagePlan;review:ImageReviewRecord;grant:ImageExecutionGrant;epoch:string;bytes:Uint8Array}>;
type Dependencies=Readonly<{ledger:Pick<ImageExecutionLedger,'claim'|'advance'|'receipt'>;
  resolveAuthorizedSnapshot:(q:Request)=>Promise<Snapshot>;readEnrollment:()=>ReturnType<typeof readOwnerEnrollment>;
  sessionFactory:typeof createApprovedImageHttpsSession;now?:()=>number;waitForReadiness?:(ms:number)=>Promise<void>}>;
export function createApprovedImageExecution(d:Dependencies){
  const now=d.now??Date.now;
  async function snapshot(q:Request){
    const s=await d.resolveAuthorizedSnapshot(q),p=parseImagePlan(s.plan),bytes=Buffer.from(s.bytes);
    const review=Object.freeze({...s.review}),grant=Object.freeze({...s.grant});
    if(p.draftId!==q.draftId||p.planId!==q.planId||p.workspaceId!==workspace||imagePlanHash(p)!==q.hash)throw Error('plan binding denied');
    assertApprovedImagePlan(p,q.hash,bytes,now());
    const e=await d.readEnrollment();
    if(e.accountId!==p.accountId||e.expiresAt<=Math.floor(now()/1000)+60||grant.expiresAt<=now())throw Error('owner or grant expired');
    return {p,bytes,review,grant,epoch:s.epoch,e};
  }
  return Object.freeze({
    async apply(raw:Request){
      const q=Object.freeze({draftId:raw.draftId,planId:raw.planId,hash:raw.hash});
      if(!uuid(q.draftId)||!uuid(q.planId)||!(/^[a-f0-9]{64}$/).test(q.hash))throw Error('invalid execution request');
      const initial=await snapshot(q);
      // A claim with an ambiguous acknowledgement MUST NOT open transport.
      let c=await d.ledger.claim(initial.p,initial.review,initial.grant,initial.epoch,now());
      const guard=async()=>{
        const s=await snapshot(q);
        if(s.epoch!==initial.epoch||JSON.stringify(s.grant)!==JSON.stringify(initial.grant)||
          JSON.stringify(s.review)!==JSON.stringify(initial.review)||!s.bytes.equals(initial.bytes)||
          s.e.accountId!==initial.e.accountId||s.e.subject!==initial.e.subject||s.e.expiresAt!==initial.e.expiresAt||
          s.e.credentials.clientId!==initial.e.credentials.clientId||s.e.credentials.clientSecret!==initial.e.credentials.clientSecret||
          s.e.credentials.accessToken!==initial.e.credentials.accessToken||now()>=c.expiresAt)throw Error('execution authority changed');
      };
      const advance=async(stage:ImageExecutionStage,extra:{imageUrn?:string;providerId?:string}={})=>{
        c=await d.ledger.advance(c,{stage,...extra},now());
      };
      const unknown=()=>Object.freeze({draftId:q.draftId,planId:q.planId,state:'unknown' as const,
        imageIdKnown:c.imageUrn!==null,providerIdKnown:false,verified:false as const,reconciliationRequired:true,
        retryAllowed:false as const,publicationEnabled:false as const});
      try{
        await guard();
        const session=d.sessionFactory({plan:initial.p,approvedHash:q.hash,bytes:initial.bytes,enrollment:initial.e,expiresAt:c.expiresAt});
        await session.verifyIdentity();
        await guard();await advance('registering');await guard();
        const registration=await session.register();
        if(registration.image)await advance('registered',{imageUrn:registration.image});
        if(registration.state!=='registered')throw Error('registration uncertain');
        await guard();await session.verifyIdentity();
        await guard();await advance('uploading');await guard();
        if(!await session.upload())throw Error('upload uncertain');
        await advance('uploaded');
        // One claim, one upload and one post. Only an authenticated exact
        // pending status can permit another bounded read, never a write retry.
        let available=false;
        for(let i=0;i<MAX_IMAGE_READINESS_CHECKS;i++){
          await guard();await session.verifyIdentity();
          await guard();await advance('checking');await guard();
          const readiness=await session.availability();
          if(readiness==='available'){available=true;break;}
          if(readiness!=='pending'||i+1>=MAX_IMAGE_READINESS_CHECKS)break;
          if(now()+IMAGE_READINESS_INTERVAL_MS>=c.expiresAt)break;
          if(d.waitForReadiness)await d.waitForReadiness(IMAGE_READINESS_INTERVAL_MS);
          else await delay(IMAGE_READINESS_INTERVAL_MS);
        }
        if(!available)throw Error('availability not confirmed');
        await advance('available');
        await guard();await advance('submitting');await guard();
        const result=await session.post();
        if(result.state==='accepted'&&result.providerId)await advance('accepted',{providerId:result.providerId});
        else await advance(result.state==='failed'?'failed':'unknown');
        return await d.ledger.receipt(workspace,q.draftId,q.planId);
      }catch{
        // A failed CAS or lost provider response cannot release a claim. Even
        // a lost final acknowledgement returns uncertain until reconciled.
        if(!['accepted','failed','unknown'].includes(c.stage)){
          try{await advance('unknown');}catch{/* retain prior durable stage */}
        }
        return unknown();
      }
    }
  });
}
