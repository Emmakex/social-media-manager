// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// One pending owner-confirmed receive plan per process. No file reference or
// credential persisted, no automatic retry after restart or ambiguous transfer.
import { createHash,randomUUID,type KeyObject } from 'node:crypto';
import type { OwnerSessionPort } from '../runtime/owner-session.ts';
import type { Context } from './publication-service.ts';
import { requireVideoIntakeOwner,validateVideoIntakeReference,type VideoIntakeReference } from './video-intake-executor.ts';
import { signVideoReceiveGrantCandidate,openSignedVideoReceiveAuthorityCandidate,type SignedVideoReceiveGrant,type VideoReceiveTrust } from '../runtime/video-receive-delegation.ts';
type Access=Readonly<{context:Context;scopes:readonly string[]}>;
type Descriptor=Readonly<{sha256:string;byteLength:number}>;
type Trust=Readonly<{trust:VideoReceiveTrust;fingerprint:string}>;
type Plan=Readonly<Descriptor & {planId:string;hash:string;expiresAt:number;host:string;epoch:string;policyEpoch:string;fingerprint:string;referenceHash:string|null}>;
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
function deny():never{throw Error('video receive authorization unavailable; check status before continuing');}
export function createVideoReceiveService(d:Readonly<{sessions:OwnerSessionPort;readTrust:()=>Promise<Trust>;readKey:()=>Promise<KeyObject>;
  policy:()=>Promise<{host:string;epoch:string;ingestionEnabled:boolean}>;status:()=>Promise<{state:string}>;
  identify?:(url:string,host:string,check:()=>Promise<void>,s:AbortSignal)=>Promise<Descriptor>;
  forward:(url:string,host:string,g:SignedVideoReceiveGrant,check:()=>Promise<void>,s:AbortSignal)=>Promise<unknown>;now?:()=>number}>){
  const now=d.now??Date.now;
  let plan:Plan|undefined,approved=false,busy=false,used=false;
  const auth=(c:Context,t:string)=>{if(c.actorId!=='smm-owner'||c.workspaceId!=='smm-owner-workspace'||c.channel!=='owner-ui'||!d.sessions.authenticated(t))deny();};
  const view=(p:Plan)=>Object.freeze({planId:p.planId,hash:p.hash,sha256:p.sha256,byteLength:p.byteLength,expiresAt:p.expiresAt,identifiedFromAttachment:p.referenceHash!==null,publicationEnabled:false as const});
  const live=(id:string)=>{if(!plan||!uuid.test(id)||plan.planId!==id||now()>=plan.expiresAt||used)deny();return plan;};
  async function check(p:Plan){
    if(live(p.planId)!==p)deny();
    const t=await d.readTrust(),s=await d.policy();
    if(t.fingerprint!==p.fingerprint||t.trust.epoch!==p.epoch||s.host!==p.host||s.epoch!==p.policyEpoch||!s.ingestionEnabled||live(p.planId)!==p)deny();
    return {t,s};
  }
  const referenceHash=(v:VideoIntakeReference)=>createHash('sha256').update(JSON.stringify(['video-reference-v1',v.file_id])).digest('hex');
  async function prepareInternal(v:Descriptor|VideoIntakeReference,a:()=>Promise<Access>,outer:AbortSignal,fromAttachment:boolean){
      if(busy||outer.aborted)deny();busy=true;
      const signal=AbortSignal.any([outer,AbortSignal.timeout(110000)]);
      try{
        requireVideoIntakeOwner(await a());
        if(plan&&!used&&now()<plan.expiresAt)deny();
        if((await d.status()).state!=='idle')deny();
        const t=await d.readTrust(),s=await d.policy();if(!s.ingestionEnabled)deny();
        let descriptor:Descriptor,refHash:string|null=null;
        if(fromAttachment){
          if(!d.identify||!('file_id' in v))deny();
          validateVideoIntakeReference(v,s.host);refHash=referenceHash(v);
          let last=-Infinity;
          const check=async(force=false)=>{
            if(signal.aborted)deny();
            if(force||performance.now()-last>=1000){requireVideoIntakeOwner(await a());last=performance.now();}
            const current=await d.readTrust(),policy=await d.policy();
            if(JSON.stringify(current)!==JSON.stringify(t)||JSON.stringify(policy)!==JSON.stringify(s)||signal.aborted)deny();
          };
          await check(true);descriptor=await d.identify(v.download_url,s.host,()=>check(),signal);await check(true);
          if((await d.status()).state!=='idle')deny();
        }else{if(!('sha256' in v))deny();descriptor=v;}
        if(!/^[a-f0-9]{64}$/.test(descriptor.sha256)||!Number.isSafeInteger(descriptor.byteLength)||descriptor.byteLength<16||descriptor.byteLength>160*1024*1024)deny();
        const key=await d.readKey(),created=now();
        // Confirm that the installed key matches the root pin without retaining
        // or exposing a signature or key. The real grant is minted at start.
        signVideoReceiveGrantCandidate(t.trust,key,descriptor,created);
        requireVideoIntakeOwner(await a());if(signal.aborted)deny();
        const planId=randomUUID(),expiresAt=created+600000;
        const hash=createHash('sha256').update(JSON.stringify(['video-receive-owner-v1',planId,descriptor.sha256,descriptor.byteLength,expiresAt,t.trust.epoch,t.fingerprint,s.host,s.epoch,refHash])).digest('hex');
        plan=Object.freeze({sha256:descriptor.sha256,byteLength:descriptor.byteLength,planId,expiresAt,hash,host:s.host,epoch:t.trust.epoch,policyEpoch:s.epoch,fingerprint:t.fingerprint,referenceHash:refHash});
        approved=false;used=false;return view(plan);
      }finally{busy=false;}
  }
  return Object.freeze({
    prepare:(v:Descriptor,a:()=>Promise<Access>,signal:AbortSignal)=>prepareInternal(v,a,signal,false),
    prepareAttachment:(v:VideoIntakeReference,a:()=>Promise<Access>,signal:AbortSignal)=>prepareInternal(v,a,signal,true),
    async review(c:Context,t:string,id:string){
      auth(c,t);const p=live(id);if(approved||busy)deny();await check(p);auth(c,t);
      if(approved||busy)deny();
      return Object.freeze({...view(p),csrf:d.sessions.issue(t,{draftId:id,planId:id,hash:p.hash,expiresAt:p.expiresAt})});
    },
    async approve(c:Context,t:string,id:string,hash:string,csrf:string,confirm:string){
      auth(c,t);const p=live(id);if(approved||busy||confirm!=='receive-only'||hash!==p.hash)deny();
      await check(p);auth(c,t);
      if(approved||busy||!d.sessions.consume(t,csrf,{draftId:id,planId:id,hash}))deny();
      approved=true;return Object.freeze({planId:id,state:'receive-approved' as const,publicationEnabled:false as const});
    },
    async receive(v:VideoIntakeReference,a:()=>Promise<Access>,outer?:AbortSignal){
      if(busy||!plan||!approved||used||outer?.aborted)deny();busy=true;
      try{
        const p=live(plan.planId);requireVideoIntakeOwner(await a());
        validateVideoIntakeReference(v,p.host);
        if(p.referenceHash!==null&&p.referenceHash!==referenceHash(v))deny();
        if((await d.status()).state!=='idle')deny();
        const {t,s}=await check(p);
        const key=await d.readKey();
        requireVideoIntakeOwner(await a());if(outer?.aborted)deny();
        await check(p);
        const startedAt=now(),g=signVideoReceiveGrantCandidate(t.trust,key,p,startedAt,Math.min(startedAt+120000,p.expiresAt));
        const authority=await openSignedVideoReceiveAuthorityCandidate(g,d.readTrust,now);
        // Consume local approval before any download. Broker independently
        // consumes the signed approval ID durably before storing bytes.
        used=true;approved=false;
        const signal=AbortSignal.any([outer??new AbortController().signal,AbortSignal.timeout(Math.max(1,Math.min(110000,g.approval.expiresAt-now())))]);
        let last=-Infinity;
        const verify=async(force=false)=>{
          if(signal.aborted)deny();
          if(force||performance.now()-last>=1000){requireVideoIntakeOwner(await a());last=performance.now();}
          await authority.check();
          const policy=await d.policy();
          if(!policy.ingestionEnabled||policy.epoch!==s.epoch||policy.host!==p.host||signal.aborted)deny();
        };
        await verify(true);
        const result=await d.forward(v.download_url,p.host,g,()=>verify(),signal);
        await verify(true);
        if(!result||typeof result!=='object'||(result as {state?:unknown}).state!=='queued')deny();
        return Object.freeze({state:'queued',decoderVerified:false,publicationEnabled:false});
      }finally{busy=false;}
    }
  });
}
export type VideoReceiveService=ReturnType<typeof createVideoReceiveService>;
