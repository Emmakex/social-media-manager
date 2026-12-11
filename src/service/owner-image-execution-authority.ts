// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Unmounted owner UI service and trusted snapshot resolver. The owner browser
// and per-call OAuth adapters are separate trust boundaries. No provider calls.
import { createHash,randomUUID } from 'node:crypto';
import { loadOwnerImageReview,renderOwnerImageReview } from '../runtime/owner-image-review.ts';
import type { OwnerSessions } from '../runtime/owner-session.ts';
import type { PrivateImageStore } from '../storage/private-image-store.ts';
import type { ImageReviewPort,ImageReviewRecord } from '../storage/image-review-ledger.ts';
import type { ImageGrantPort,GrantRecord } from '../storage/image-execution-grants.ts';
import type { ImageExecutionGrant } from '../storage/image-execution-ledger.ts';
import type { ImagePlan } from '../core/linkedin-image-plan.ts';
import type { Context } from './publication-service.ts';
const workspace='smm-owner-workspace',actor='smm-owner';
const owner:Context=Object.freeze({actorId:actor,workspaceId:workspace,channel:'owner-ui'});
const uuid=(s:unknown):s is string=>typeof s==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(s);
const hex=(s:unknown):s is string=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
export type ImageExecutionRequest=Readonly<{draftId:string;planId:string;hash:string}>;
export type ImageExecutionAccess=Readonly<{context:Context;scopes:readonly string[]}>;
type Dependencies=Readonly<{sessions:Pick<OwnerSessions,'authenticated'|'issue'|'consume'>;
  readPlan:(w:string,d:string,p:string)=>Promise<unknown>;reviews:Pick<ImageReviewPort,'findOne'>;grants:ImageGrantPort;
  assets:Pick<PrivateImageStore,'read'>;resolveAccount:()=>Promise<string>;readActiveEpoch:()=>Promise<string|null>;now?:()=>number}>;
function context(c:Context,channel:Context['channel']){
  if(c.actorId!==actor||c.workspaceId!==workspace||c.channel!==channel)throw Error('owner context denied');
}
export function requireImageExecutionAccess(a:ImageExecutionAccess,apply:boolean){
  context(a.context,'mcp');
  const scopes=a.scopes;
  if(!Array.isArray(scopes)||new Set(scopes).size!==scopes.length||!scopes.includes('social:read')||
    scopes.some(s=>!['social:read','social:draft','social:apply'].includes(s))||
    (scopes.includes('social:apply')&&!scopes.includes('social:draft'))||
    (apply&&!scopes.includes('social:apply')))throw Error('execution scope denied');
}
function checkedReview(p:ImagePlan,h:string,r:ImageReviewRecord|null,now:number){
  if(!r||r._id!==p.planId||r.draftId!==p.draftId||r.workspaceId!==workspace||r.accountId!==p.accountId||
    r.approvedBy!==actor||r.schema!=='linkedin-image-review-v1'||r.state!=='reviewed'||r.executionEligible!==false||
    r.hash!==h||r.imageSha256!==p.image.sha256||r.expiresAt!==p.expiresAt||
    !Number.isSafeInteger(r.approvedAt)||r.approvedAt<=0||r.approvedAt>now||r.expiresAt<=now)throw Error('review unavailable');
  return Object.freeze({...r});
}
function challenge(p:ImagePlan,h:string,epoch:string){
  return createHash('sha256').update(JSON.stringify(['image-execution-owner-challenge-v1',p.planId,h,epoch])).digest('hex');
}
function checkedGrant(g:GrantRecord|null,p:ImagePlan,h:string,r:ImageReviewRecord,epoch:string,now:number):ImageExecutionGrant{
  if(!g||g._id!==p.planId||g.planId!==p.planId||g.draftId!==p.draftId||g.workspaceId!==workspace||
    g.schema!=='image-execution-grant-v1'||g.approvedBy!==actor||g.version!=='202610'||!uuid(g.grantId)||
    g.accountId!==p.accountId||g.hash!==h||g.imageSha256!==p.image.sha256||g.epoch!==epoch||
    !Number.isSafeInteger(g.issuedAt)||g.issuedAt<r.approvedAt||g.issuedAt>now||
    !Number.isSafeInteger(g.expiresAt)||g.expiresAt<=now||g.expiresAt>p.expiresAt||g.expiresAt-g.issuedAt>600000)throw Error('execution grant unavailable');
  // Return only exact grant fields, no Mongo metadata or arbitrary extra keys.
  return Object.freeze({schema:g.schema,grantId:g.grantId,epoch:g.epoch,approvedBy:g.approvedBy,
    workspaceId:g.workspaceId,draftId:g.draftId,planId:g.planId,accountId:g.accountId,hash:g.hash,
    imageSha256:g.imageSha256,version:g.version,issuedAt:g.issuedAt,expiresAt:g.expiresAt});
}
export function createOwnerImageExecutionAuthority(d:Dependencies){
  const now=d.now??Date.now;
  async function epoch(){const e=await d.readActiveEpoch();if(!hex(e))throw Error('execution disabled');return e;}
  async function snapshot(draftId:string,planId:string){
    if(!uuid(draftId)||!uuid(planId))throw Error('invalid identifiers');
    const active=await epoch(),raw=await d.readPlan(workspace,draftId,planId),account=await d.resolveAccount();
    const r=await loadOwnerImageReview(owner,raw,account,d.assets,now);
    if(r.plan.draftId!==draftId||r.plan.planId!==planId)throw Error('plan unavailable');
    const review=checkedReview(r.plan,r.hash,await d.reviews.findOne(workspace,draftId,planId),now());
    if(await epoch()!==active||await d.resolveAccount()!==r.plan.accountId||r.plan.expiresAt<=now())throw Error('authority changed');
    return {...r,review,epoch:active};
  }
  return Object.freeze({
    async review(c:Context,token:string,draftId:string,planId:string){
      context(c,'owner-ui');if(!d.sessions.authenticated(token))throw Error('owner session required');
      const s=await snapshot(draftId,planId);
      if(await d.grants.findOne(workspace,draftId,planId))throw Error('grant already exists');
      const csrf=d.sessions.issue(token,{draftId,planId,hash:challenge(s.plan,s.hash,s.epoch),expiresAt:s.plan.expiresAt});
      return renderOwnerImageReview(s,csrf,now(),'execution');
    },
    async authorize(c:Context,token:string,q:ImageExecutionRequest,csrf:string,confirm:string){
      context(c,'owner-ui');if(confirm!=='publish'||!hex(q.hash)||!hex(csrf)||!d.sessions.authenticated(token))throw Error('explicit execution consent required');
      const request=Object.freeze({...q}),s=await snapshot(request.draftId,request.planId);
      if(request.hash!==s.hash||!d.sessions.consume(token,csrf,{draftId:request.draftId,planId:request.planId,hash:challenge(s.plan,s.hash,s.epoch)}))throw Error('execution challenge denied');
      const issuedAt=now(),expiresAt=Math.min(s.plan.expiresAt,issuedAt+600000);
      if(expiresAt<=issuedAt||await epoch()!==s.epoch||await d.resolveAccount()!==s.plan.accountId||!d.sessions.authenticated(token))throw Error('authority expired');
      const grant:GrantRecord=Object.freeze({_id:s.plan.planId,schema:'image-execution-grant-v1',grantId:randomUUID(),
        epoch:s.epoch,approvedBy:actor,workspaceId:workspace,draftId:s.plan.draftId,planId:s.plan.planId,
        accountId:s.plan.accountId,hash:s.hash,imageSha256:s.plan.image.sha256,version:'202610',issuedAt,expiresAt});
      checkedGrant(grant,s.plan,s.hash,s.review,s.epoch,now());
      await d.grants.insertOne(grant);
      return Object.freeze({draftId:request.draftId,planId:request.planId,state:'authorized' as const,expiresAt,publicationPerformed:false as const});
    },
    // The request-scoped authorize adapter MUST freshly introspect the same
    // request's token and binding. No cached access or grant passed from chat.
    resolver(authorize:()=>Promise<ImageExecutionAccess>){
      return async(q:ImageExecutionRequest)=>{
        requireImageExecutionAccess(await authorize(),true);
        const s=await snapshot(q.draftId,q.planId);
        if(s.hash!==q.hash)throw Error('hash denied');
        const grant=checkedGrant(await d.grants.findOne(workspace,q.draftId,q.planId),s.plan,s.hash,s.review,s.epoch,now());
        requireImageExecutionAccess(await authorize(),true);
        if(await epoch()!==s.epoch||await d.resolveAccount()!==s.plan.accountId||grant.expiresAt<=now())throw Error('authority changed');
        return {plan:s.plan,review:s.review,grant,epoch:s.epoch,bytes:s.bytes};
      };
    }
  });
}
