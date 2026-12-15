// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Explicit owner approval and single provider submission. No provider call on review.
import { createHash } from 'node:crypto';
import { parseVideoPlan,videoPlanHash } from '../core/linkedin-video-plan.ts';
import { prepareReviewedVideoPostCandidate } from '../runtime/video-reviewed-post-candidate.ts';
import type { OwnerSessionPort } from '../runtime/owner-session.ts';
import type { VideoPostStore,PostGrant,PostOutcome } from '../storage/video-post-store.ts';
import type { Context } from './publication-service.ts';
const workspace='smm-owner-workspace',actor='smm-owner';
type Identity=Readonly<{accountId:string;owner:string}>;
type Descriptor=Readonly<{sha256:string;byteLength:number}>;
type Receipt=Readonly<Descriptor & {owner:string;video:string;parts:number}>;
type Access=Readonly<{context:Context;scopes:readonly string[]}>;
export type VideoPublicationGate=Readonly<{epoch:string;createdAfter:number}>;
type Deps=Readonly<{sessions:OwnerSessionPort;readPlan:(w:string,d:string,p:string)=>Promise<unknown>;resolveIdentity:()=>Promise<Identity>;
  readUploadedReceipt:(owner:string,d:Descriptor)=>Promise<Receipt>;store:VideoPostStore;gate:()=>Promise<VideoPublicationGate>;
  verifyAvailable:(i:Identity,r:Receipt,s:AbortSignal)=>Promise<void>;
  send:(i:Identity,r:Receipt,text:string,title:string,s:AbortSignal)=>Promise<PostOutcome>;now?:()=>number;operationGate?:import('./video-operation-gate.ts').VideoOperationGate}>;
function deny():never{throw Error('video publication denied or uncertain; inspect receipt before continuing');}
export function createVideoPublication(d:Deps){
  const now=d.now??Date.now;let busy=false;
  const owner=(c:Context,channel:Context['channel'])=>{if(c.actorId!==actor||c.workspaceId!==workspace||c.channel!==channel)deny();};
  const browser=(c:Context,t:string)=>{owner(c,'owner-ui');if(!d.sessions.authenticated(t))deny();};
  const authorize=async(a:()=>Promise<Access>,apply:boolean)=>{const v=await a();owner(v.context,'mcp');if(!v.scopes.includes('social:read')||(apply&&!v.scopes.includes('social:apply')))deny();return v;};
  async function snapshot(draftId:string,planId:string){
    const gate=await d.gate(),p=parseVideoPlan(await d.readPlan(workspace,draftId,planId));
    if(p.draftId!==draftId||p.planId!==planId||p.expiresAt<=now())deny();
    const i=await d.resolveIdentity(),r=await d.readUploadedReceipt(i.owner,p.video);
    const candidate=prepareReviewedVideoPostCandidate(p,videoPlanHash(p),i,r,now());
    const current=await d.resolveIdentity(),g=await d.gate();
    if(current.accountId!==i.accountId||current.owner!==i.owner||JSON.stringify(g)!==JSON.stringify(gate))deny();
    const hash=createHash('sha256').update(JSON.stringify(['video-publication-v1',gate.epoch,gate.createdAfter,videoPlanHash(p),candidate.body,r.parts,candidate.providerVersion])).digest('hex');
    return {p,i,r,hash,gate};
  }
  function grant(s:Awaited<ReturnType<typeof snapshot>>,approvedAt:number):PostGrant{
    if(approvedAt<s.gate.createdAfter||approvedAt>=s.p.expiresAt||approvedAt>now())deny();
    return {schema:'video-post-grant-v1',draftId:s.p.draftId,planId:s.p.planId,accountId:s.i.accountId,owner:s.i.owner,sha256:s.p.video.sha256,
      hash:s.hash,epoch:s.gate.epoch,approvedAt,expiresAt:s.p.expiresAt};
  }
  return Object.freeze({
    async review(c:Context,t:string,draftId:string,planId:string){
      browser(c,t);const s=await snapshot(draftId,planId);await d.store.unused(grant(s,now()));browser(c,t);
      const csrf=d.sessions.issue(t,{draftId,planId,hash:s.hash,expiresAt:s.p.expiresAt});
      return Object.freeze({draftId,planId,hash:s.hash,csrf,title:s.p.title,text:s.p.text,visibility:'PUBLIC' as const,account:'linkedin-personal' as const,video:s.p.video,expiresAt:s.p.expiresAt,publicationEnabled:false as const});
    },
    async previewDescriptor(c:Context,t:string,draftId:string,planId:string,hash:string){
      browser(c,t);const s=await snapshot(draftId,planId);browser(c,t);if(s.hash!==hash)deny();
      return {video:s.p.video,expiresAt:s.p.expiresAt};
    },
    async approve(c:Context,t:string,draftId:string,planId:string,hash:string,csrf:string,confirm:string){
      browser(c,t);if(confirm!=='publish-once')deny();
      const s=await snapshot(draftId,planId);browser(c,t);
      if(s.hash!==hash||!d.sessions.consume(t,csrf,{draftId,planId,hash}))deny();
      await d.store.grant(grant(s,now()));
      return {draftId,planId,hash,state:'publication-approved' as const};
    },
    async apply(draftId:string,planId:string,hash:string,a:()=>Promise<Access>,outer:AbortSignal){
      if(busy||outer.aborted)deny();const release=d.operationGate?.acquire();busy=true;
      try{
        await authorize(a,true);
        const approved=await d.store.readGrant(planId),s=await snapshot(draftId,planId);
        if(hash!==s.hash||JSON.stringify(approved)!==JSON.stringify(grant(s,approved.approvedAt)))deny();
        const signal=AbortSignal.any([outer,AbortSignal.timeout(Math.max(1,Math.min(45000,s.p.expiresAt-now())))]);
        const check=async()=>{
          if(signal.aborted)deny();await authorize(a,true);
          const fresh=await snapshot(draftId,planId),g=await d.store.readGrant(planId);
          if(fresh.hash!==hash||JSON.stringify(g)!==JSON.stringify(approved)||signal.aborted)deny();
        };
        await d.store.unused(approved);await check();await d.verifyAvailable(s.i,s.r,signal);
        const availableAt=now();await check();
        const attempt=await d.store.claim(approved,s.r.video);
        try{
          await attempt.started();await check();
          if(now()-availableAt>30000||signal.aborted)deny();
          let v:PostOutcome;try{v=await d.send(s.i,s.r,s.p.text,s.p.title,signal);}catch{v={state:'unknown',providerId:null,httpStatus:null};}
          await attempt.finish(v);
          return Object.freeze({...v,retryAllowed:false as const,publicationVerified:false as const});
        }finally{await attempt.close();}
      }catch{deny();}finally{busy=false;release?.();}
    },
    async status(planId:string,a:()=>Promise<Access>){
      const access=await authorize(a,false),g=await d.store.readGrant(planId),i=await d.resolveIdentity();
      if(g.accountId!==i.accountId||g.owner!==i.owner)deny();
      let v=await d.store.status(g);
      let approvedGate:VideoPublicationGate|undefined;
      let approval:Readonly<{draftId:string;planId:string;hash:string;expiresAt:number}>|undefined;
      // A receipt is readable with read scope even after expiry. Only the
      // owner with apply scope may recover a CURRENT, unconsumed grant hash.
      // No provider availability probe, claim, grant creation or post here.
      if(v.state==='not-started'&&access.scopes.includes('social:apply')&&!busy&&g.expiresAt>now()){
        try{
          const s=await snapshot(g.draftId,planId);
          if(JSON.stringify(g)!==JSON.stringify(grant(s,g.approvedAt)))deny();
          await d.store.unused(g);
          const fresh=await d.store.readGrant(planId);
          if(JSON.stringify(fresh)!==JSON.stringify(g))deny();
          approvedGate=s.gate;
          approval=Object.freeze({draftId:g.draftId,planId,hash:g.hash,expiresAt:g.expiresAt});
        }catch{/* stale, revoked, changed or uncertain approval: disclose no hash */}
      }
      const freshAccess=await authorize(a,false),current=await d.resolveIdentity();
      if(current.accountId!==g.accountId||current.owner!==g.owner)deny();
      v=await d.store.status(g);
      if(approval){
        try{
          const gate=await d.gate();
          if(JSON.stringify(gate)!==JSON.stringify(approvedGate)||g.approvedAt>now())approval=undefined;
        }catch{approval=undefined;}
      }
      if(v.state!=='not-started'||busy||!freshAccess.scopes.includes('social:apply')||g.expiresAt<=now())approval=undefined;
      return Object.freeze({planId,...v,...(approval?{approval}:{}),retryAllowed:false as const,publicationVerified:false as const});
    }
  });
}
export type VideoPublication=ReturnType<typeof createVideoPublication>;
