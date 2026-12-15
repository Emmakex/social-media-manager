// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// One bounded in-process worker, detached only from HTTP request lifetime.
// No OAuth token persisted, no restart/resume/retry, durable launch/outcome.
import { assertCurrentUploadPlan,parseVideoUploadGrant,uploadApprovalHash } from '../core/video-upload-approval.ts';
import { requireUploadMcpOwner } from './video-upload-approval-service.ts';
import type { VideoUploadGrantStore } from '../storage/video-upload-grant-store.ts';
import type { createApprovedVideoUploadExecutor } from '../runtime/video-approved-upload.ts';
import type { Context } from './publication-service.ts';
type Access=Readonly<{context:Context;scopes:readonly string[]}>;
type Authorize=()=>Promise<Access>;
function deny():never{throw Error('video upload job unavailable; do not retry an uncertain start');}
export function createVideoUploadJobs(d:Readonly<{store:VideoUploadGrantStore;execute:ReturnType<typeof createApprovedVideoUploadExecutor>;
  resolveIdentity:()=>Promise<{accountId:string;owner:string}>;now?:()=>number;operationGate?:import('./video-operation-gate.ts').VideoOperationGate}>){
  const now=d.now??Date.now;
  const shutdown=new AbortController();
  let active:string|undefined,task:Promise<void>|undefined;
  const requireApply=(a:Access)=>{requireUploadMcpOwner(a);if(!a.scopes.includes('social:apply'))deny();};
  const identity=async(p:{accountId:string;owner:string})=>{
    const i=await d.resolveIdentity();if(i.accountId!==p.accountId||i.owner!==p.owner)deny();
  };
  return Object.freeze({
    async start(id:string,hash:string,authorize:Authorize,request:AbortSignal){
      if(active||shutdown.signal.aborted||request.aborted)deny();
      const release=d.operationGate?.acquire();
      active=id;
      try{
        const check=async()=>{if(shutdown.signal.aborted)deny();const a=await authorize();requireApply(a);return a;};
        await check();if(request.aborted)deny();
        const g=parseVideoUploadGrant(await d.store.readGrant(id)),p=assertCurrentUploadPlan(g.plan,now());
        if(g.hash!==hash||p.planId!==id||g.approvedAt>now())deny();
        await identity(p);await check();if(request.aborted)deny();
        if(await d.store.jobState(p)!=='not-started')deny();
        await d.store.start(p,hash);
        // If the request disappears after the durable marker, the explicit
        // authenticated start still owns exactly one attempt. On restart
        // an unfinished marker is reported unknown, never requeued.
        const signal=AbortSignal.any([shutdown.signal,AbortSignal.timeout(Math.max(1,p.expiresAt-now()))]);
        task=(async()=>{
          let state:'available'|'processing'|'stopped'='stopped';
          try{const r=await d.execute(id,hash,check,signal);if(r.state==='available'||r.state==='processing')state=r.state;}
          catch{/* durable provider attempt journal retains details; no retry */}
          try{await d.store.finish(p,hash,state);}catch{/* missing outcome is unknown */}
          finally{active=undefined;release?.();}
        })();
        return Object.freeze({planId:id,state:'started' as const,publicationEnabled:false as const,retryAllowed:false as const});
      }catch{active=undefined;release?.();deny();}
    },
    async status(id:string,authorize:Authorize){
      const a=await authorize();
      if(a.context.actorId!=='smm-owner'||a.context.workspaceId!=='smm-owner-workspace'||a.context.channel!=='mcp'||!a.scopes.includes('social:read'))deny();
      const p=await d.store.readPlan(id);await identity(p);
      const state=await d.store.jobState(p);
      const fresh=await authorize();
      if(fresh.context.actorId!==a.context.actorId||fresh.context.workspaceId!==a.context.workspaceId||fresh.context.channel!=='mcp'||!fresh.scopes.includes('social:read'))deny();
      return Object.freeze({planId:id,state:state==='started'?(active===id?'running':'unknown'):state,
        publicationEnabled:false as const,retryAllowed:false as const});
    },
    async close(){shutdown.abort();await task;}
  });
}
export type VideoUploadJobs=ReturnType<typeof createVideoUploadJobs>;
