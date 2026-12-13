// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Explicit owner upload-only approval; unmounted. Browser challenge is scoped
// independently from review and publication. Only exact validated media.
import { randomUUID } from 'node:crypto';
import { assertCurrentUploadPlan,parseVideoUploadPlan,parseVideoUploadGrant,uploadApprovalHash,UPLOAD_APPROVAL_MS,type VideoUploadPlan } from '../core/video-upload-approval.ts';
import type { VideoUploadGrantStore } from '../storage/video-upload-grant-store.ts';
import type { OwnerSessionPort } from '../runtime/owner-session.ts';
import type { VideoUploadRangeReader } from '../providers/linkedin-video-upload-sequence.ts';
import type { Context } from './publication-service.ts';
type Access=Readonly<{context:Context;scopes:readonly string[]}>;
type Identity=Readonly<{accountId:string;owner:string}>;
type Descriptor=Readonly<{sha256:string;byteLength:number}>;
function deny():never{throw Error('video upload approval rejected');}
export function requireUploadMcpOwner(a:Access){
  if(a.context.actorId!=='smm-owner'||a.context.workspaceId!=='smm-owner-workspace'||a.context.channel!=='mcp'||
    !a.scopes.includes('social:read')||!a.scopes.includes('social:draft'))deny();
}
export function createVideoUploadApprovalService(d:Readonly<{store:VideoUploadGrantStore;sessions:OwnerSessionPort;
  resolveIdentity:()=>Promise<Identity>;read:VideoUploadRangeReader;now?:()=>number}>){
  const now=d.now??Date.now;
  const auth=(c:Context,t:string)=>{
    if(c.actorId!=='smm-owner'||c.workspaceId!=='smm-owner-workspace'||c.channel!=='owner-ui'||!d.sessions.authenticated(t))deny();
  };
  async function check(p:VideoUploadPlan,signal:AbortSignal){
    assertCurrentUploadPlan(p,now());
    const i=await d.resolveIdentity();
    if(i.accountId!==p.accountId||i.owner!==p.owner||signal.aborted)deny();
    const bytes=await d.read(Object.freeze({sha256:p.sha256,byteLength:p.byteLength}),0,15,signal);
    const current=await d.resolveIdentity();
    if(!Buffer.isBuffer(bytes)||bytes.length!==16||current.accountId!==i.accountId||current.owner!==i.owner||signal.aborted)deny();
    assertCurrentUploadPlan(p,now());
  }
  const presentation=(p:VideoUploadPlan)=>Object.freeze({planId:p.planId,hash:uploadApprovalHash(p),sha256:p.sha256,
    byteLength:p.byteLength,expiresAt:p.expiresAt,account:'linkedin-personal' as const,purpose:'upload-only' as const,publicationEnabled:false as const});
  return Object.freeze({
    async prepare(v:Descriptor,authorize:()=>Promise<Access>,outer:AbortSignal){
      const signal=AbortSignal.any([outer,AbortSignal.timeout(20000)]);
      requireUploadMcpOwner(await authorize());
      if(signal.aborted)deny();
      const i=await d.resolveIdentity(),createdAt=now();
      const p=parseVideoUploadPlan({schema:'linkedin-video-upload-approval-v1',planId:randomUUID(),accountId:i.accountId,owner:i.owner,
        sha256:v.sha256,byteLength:v.byteLength,createdAt,expiresAt:createdAt+UPLOAD_APPROVAL_MS,publicationEnabled:false});
      await check(p,signal);requireUploadMcpOwner(await authorize());
      if(signal.aborted)deny();
      await d.store.createPlan(p);
      requireUploadMcpOwner(await authorize());if(signal.aborted)deny();
      return presentation(p);
    },
    async review(c:Context,t:string,id:string,signal:AbortSignal){
      auth(c,t);const p=assertCurrentUploadPlan(await d.store.readPlan(id),now());
      await check(p,signal);auth(c,t);
      const hash=uploadApprovalHash(p),csrf=d.sessions.issue(t,{draftId:id,planId:id,hash,expiresAt:p.expiresAt});
      return Object.freeze({...presentation(p),csrf});
    },
    async previewDescriptor(c:Context,t:string,draftId:string,id:string,hash:string){
      auth(c,t);if(draftId!==id)deny();
      const p=assertCurrentUploadPlan(await d.store.readPlan(id),now());
      const i=await d.resolveIdentity();
      if(i.accountId!==p.accountId||i.owner!==p.owner||hash!==uploadApprovalHash(p))deny();
      auth(c,t);
      return Object.freeze({video:Object.freeze({sha256:p.sha256,byteLength:p.byteLength}),expiresAt:p.expiresAt});
    },
    async approve(c:Context,t:string,id:string,hash:string,csrf:string,confirm:string,signal:AbortSignal){
      auth(c,t);if(confirm!=='upload-only')deny();
      const p=assertCurrentUploadPlan(await d.store.readPlan(id),now());
      await check(p,signal);auth(c,t);
      if(hash!==uploadApprovalHash(p)||signal.aborted||!d.sessions.consume(t,csrf,{draftId:id,planId:id,hash}))deny();
      const grant=parseVideoUploadGrant({schema:'linkedin-video-upload-grant-v1',plan:p,hash,approvedAt:now(),approvedBy:'smm-owner',publicationEnabled:false});
      await d.store.recordGrant(grant);
      return Object.freeze({planId:id,hash,state:'upload-approved' as const,publicationEnabled:false as const});
    }
  });
}
