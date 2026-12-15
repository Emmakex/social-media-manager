// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Explicit owner discard of local validated copy only. No provider deletion.
import { createHash,randomUUID,type KeyObject } from 'node:crypto';
import { signCleanupGrant,parseCleanupTarget,type CleanupTarget,type CleanupTrust,type CleanupGrant } from '../runtime/video-cleanup-contract.ts';
import type { OwnerSessionPort } from '../runtime/owner-session.ts';
import type { VideoOperationGate } from './video-operation-gate.ts';
import type { Context } from './publication-service.ts';
type Access=Readonly<{context:Context;scopes:readonly string[]}>;
type Trust=Readonly<{trust:CleanupTrust;fingerprint:string}>;
type Plan=Readonly<{planId:string;hash:string;target:CleanupTarget;expiresAt:number;trust:Trust}>;
function deny():never{throw Error('video cleanup unavailable; check status before continuing');}
export function createVideoCleanupService(d:Readonly<{sessions:OwnerSessionPort;readTrust:()=>Promise<Trust>;readKey:()=>Promise<KeyObject>;
  request:(g:CleanupGrant|null,s:AbortSignal)=>Promise<{state:string;target?:unknown}>;
  operationGate:VideoOperationGate;now?:()=>number}>){
  const now=d.now??Date.now;let plan:Plan|undefined,approved=false,used=false,busy=false;
  const auth=(c:Context,t:string)=>{if(c.actorId!=='smm-owner'||c.workspaceId!=='smm-owner-workspace'||c.channel!=='owner-ui'||!d.sessions.authenticated(t))deny();};
  const authorize=async(a:()=>Promise<Access>,apply=false)=>{const v=await a(),c=v.context;
    if(c.actorId!=='smm-owner'||c.workspaceId!=='smm-owner-workspace'||c.channel!=='mcp'||!v.scopes.includes('social:read')||(apply&&!v.scopes.includes('social:apply')))deny();};
  const live=(id:string)=>{if(!plan||plan.planId!==id||now()>=plan.expiresAt||used)deny();return plan;};
  const view=(p:Plan)=>Object.freeze({planId:p.planId,hash:p.hash,sha256:p.target.sha256,byteLength:p.target.byteLength,expiresAt:p.expiresAt,publicationEnabled:false as const});
  async function check(p:Plan,s:AbortSignal){
    if(s.aborted||live(p.planId)!==p||JSON.stringify(await d.readTrust())!==JSON.stringify(p.trust))deny();
    const current=await d.request(null,s);
    if(current.state!=='validated'||JSON.stringify(parseCleanupTarget(current.target))!==JSON.stringify(p.target)||s.aborted||live(p.planId)!==p)deny();
  }
  return Object.freeze({
    async prepare(a:()=>Promise<Access>,outer:AbortSignal){
      if(busy||outer.aborted)deny();busy=true;
      try{
        await authorize(a);
        if(plan&&!used&&now()<plan.expiresAt)deny();
        const signal=AbortSignal.any([outer,AbortSignal.timeout(35000)]),trust=await d.readTrust(),r=await d.request(null,signal);
        if(r.state!=='validated')deny();
        const target=parseCleanupTarget(r.target),key=await d.readKey(),created=now();
        signCleanupGrant(trust.trust,key,target,created);
        await authorize(a);if(signal.aborted||JSON.stringify(await d.readTrust())!==JSON.stringify(trust))deny();
        const planId=randomUUID(),expiresAt=created+300000;
        const hash=createHash('sha256').update(JSON.stringify(['owner-video-cleanup-v1',planId,target,expiresAt,trust])).digest('hex');
        plan=Object.freeze({planId,hash,target,expiresAt,trust});approved=false;used=false;return view(plan);
      }finally{busy=false;}
    },
    async review(c:Context,t:string,id:string,s:AbortSignal){
      auth(c,t);const p=live(id);if(busy||approved)deny();await check(p,s);auth(c,t);
      if(busy||approved)deny();return Object.freeze({...view(p),csrf:d.sessions.issue(t,{draftId:id,planId:id,hash:p.hash,expiresAt:p.expiresAt})});
    },
    async approve(c:Context,t:string,id:string,hash:string,csrf:string,confirm:string,s:AbortSignal){
      auth(c,t);const p=live(id);if(busy||approved||confirm!=='discard-local-only'||hash!==p.hash)deny();
      await check(p,s);auth(c,t);
      if(busy||approved||!d.sessions.consume(t,csrf,{draftId:id,planId:id,hash}))deny();
      approved=true;return Object.freeze({planId:id,state:'cleanup-approved' as const,publicationEnabled:false as const});
    },
    async apply(id:string,hash:string,a:()=>Promise<Access>,outer:AbortSignal){
      if(busy||!approved||outer.aborted)deny();
      const release=d.operationGate.acquire();busy=true;
      try{
        const p=live(id);if(p.hash!==hash)deny();
        const signal=AbortSignal.any([outer,AbortSignal.timeout(55000)]);
        await authorize(a,true);await check(p,signal);
        const key=await d.readKey();await authorize(a,true);
        if(signal.aborted||live(id)!==p||JSON.stringify(await d.readTrust())!==JSON.stringify(p.trust))deny();
        const nowAt=now(),g=signCleanupGrant(p.trust.trust,key,p.target,nowAt,Math.min(p.expiresAt,nowAt+60000));
        used=true;approved=false;
        const result=await d.request(g,signal);
        if(result.state!=='empty')deny();
        return Object.freeze({state:'empty' as const,publicationEnabled:false as const,retryAllowed:false as const});
      }finally{busy=false;release();}
    }
  });
}
export type VideoCleanupService=ReturnType<typeof createVideoCleanupService>;
