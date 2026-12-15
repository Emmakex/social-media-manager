// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Draft only. Caller descriptor is a claim: broker verifies full original digest,
// validated journal and exact size before any draft can be written.
import { randomUUID } from 'node:crypto';
import { parseVideoPlan,videoPlanHash } from '../core/linkedin-video-plan.ts';
import { prepareReviewedVideoPostCandidate } from '../runtime/video-reviewed-post-candidate.ts';
import { VIDEO_DRAFT_TTL_MS,type VideoDraftStore } from '../storage/video-draft-storage.ts';
import type { Context } from './publication-service.ts';
type Access=Readonly<{context:Context;scopes:readonly string[]}>;
type Descriptor=Readonly<{sha256:string;byteLength:number}>;
type Identity=Readonly<{accountId:string;owner:string}>;
type Receipt=Readonly<Descriptor & {owner:string;video:string;parts:number}>;
export type VideoDraftInput=Readonly<{title:string;text:string;sha256:string;byteLength:number}>;
type Dependencies=Readonly<{drafts:Pick<VideoDraftStore,'create'>;resolveIdentity:()=>Promise<Identity>;
  readUploadedReceipt:(owner:string,d:Descriptor)=>Promise<Receipt>;
  readRange:(d:Descriptor,first:number,last:number,signal:AbortSignal)=>Promise<Buffer>;now?:()=>number}>;
function deny():never{throw Error('video draft rejected or unavailable');}
function requireOwner(a:Access){
  if(a.context.actorId!=='smm-owner'||a.context.workspaceId!=='smm-owner-workspace'||a.context.channel!=='mcp'||
    !a.scopes.includes('social:read')||!a.scopes.includes('social:draft'))deny();
}
export function createVideoDraftCandidate(d:Dependencies){
  const now=d.now??Date.now;
  let busy=false;
  return async(input:VideoDraftInput,authorize:()=>Promise<Access>,outer:AbortSignal)=>{
    if(busy||outer.aborted)deny();
    busy=true;
    const signal=AbortSignal.any([outer,AbortSignal.timeout(20000)]);
    const check=async()=>{if(signal.aborted)deny();requireOwner(await authorize());if(signal.aborted)deny();};
    try{
      await check();
      if(!input||typeof input!=='object'||Object.keys(input).length!==4||
        !['title','text','sha256','byteLength'].every(k=>Object.hasOwn(input,k)))deny();
      const identity=await d.resolveIdentity();
      const p=parseVideoPlan({schema:'linkedin-single-video-v1',workspaceId:'smm-owner-workspace',
        draftId:randomUUID(),planId:randomUUID(),accountId:identity.accountId,revision:1,title:input.title,text:input.text,
        visibility:'PUBLIC',expiresAt:now()+VIDEO_DRAFT_TTL_MS-1000,video:{sha256:input.sha256,byteLength:input.byteLength}});
      const receipt=await d.readUploadedReceipt(identity.owner,p.video);
      const candidate=prepareReviewedVideoPostCandidate(p,videoPlanHash(p),identity,receipt,now());
      await check();
      const proof=await d.readRange(p.video,0,15,signal);
      if(!Buffer.isBuffer(proof)||proof.length!==16||signal.aborted)deny();
      // Verify exact identity/receipt again after potentially long broker operation.
      const current=await d.resolveIdentity(),next=await d.readUploadedReceipt(current.owner,p.video);
      const rebound=prepareReviewedVideoPostCandidate(p,videoPlanHash(p),current,next,now());
      if(JSON.stringify(candidate)!==JSON.stringify(rebound)||current.owner!==identity.owner||next.parts!==receipt.parts)deny();
      await check();
      await d.drafts.create(p);
      await check();
      return Object.freeze({draftId:p.draftId,planId:p.planId,expiresAt:p.expiresAt,
        reviewUrl:'https://social.kairoseth.com/owner/video/review?'+new URLSearchParams({draftId:p.draftId,planId:p.planId}),
        state:'drafted' as const,publicationEnabled:false as const});
    }catch{deny();}finally{busy=false;}
  };
}
export type VideoDraftExecutor=ReturnType<typeof createVideoDraftCandidate>;
