// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Owner-only receive boundary. No approval creation or publication.
import type { Context } from './publication-service.ts';
import { MEDIA_SCOPE } from '../auth/media-scope.ts';
import { openVideoIntakeApprovalCandidate } from '../runtime/video-intake-approval.ts';
import { createVideoAuthorityCandidate,readVideoPolicyCandidate } from '../runtime/routine-video-policy.ts';
import { forwardInstalledVideoCandidate,videoTargetCandidate } from '../providers/chatgpt-video-download.ts';
type Access=Readonly<{context:Context;scopes:readonly string[]}>;
export type VideoIntakeReference=Readonly<{download_url:string;file_id:string;mime_type?:string;file_name?:string}>;
export type VideoIntakeExecutor=(video:VideoIntakeReference,authorize:()=>Promise<Access>,signal?:AbortSignal)=>Promise<unknown>;
function deny():never{throw Error('video intake rejected or unavailable');}
export function requireVideoIntakeOwner(a:Access){
  if(a.context.actorId!=='smm-owner'||a.context.workspaceId!=='smm-owner-workspace'||a.context.channel!=='mcp'||
     !a.scopes.includes('social:read')||!a.scopes.includes(MEDIA_SCOPE))deny();
}
export function validateVideoIntakeReference(video:VideoIntakeReference,host:string){
  if(typeof video.file_id!=='string'||!video.file_id||video.file_id.length>512||/[\x00-\x20\x7f]/.test(video.file_id)||
     video.mime_type!=='video/mp4'||typeof video.download_url!=='string'||video.download_url.length>8192)deny();
  videoTargetCandidate(video.download_url,host,video.mime_type);
}
type ApprovalReader=typeof openVideoIntakeApprovalCandidate;
type Dependencies={
  readPolicy:typeof readVideoPolicyCandidate;
  createAuthority:typeof createVideoAuthorityCandidate;
  readApproval:ApprovalReader;
  forward:typeof forwardInstalledVideoCandidate;
};
const defaults:Dependencies={readPolicy:readVideoPolicyCandidate,createAuthority:createVideoAuthorityCandidate,
  readApproval:openVideoIntakeApprovalCandidate,forward:forwardInstalledVideoCandidate};
// One active request per gateway process. The broker separately owns the
// durable single-slot admission. Remote OAuth rechecks at most 1s apart
// while bytes flow, plus mandatory uncached checks before and after transfer.
// Local approval and policy are rechecked every callback.
export function createVideoIntakeExecutorCandidate(root:string,deps:Dependencies=defaults):VideoIntakeExecutor{
  const authority=deps.createAuthority(root);
  let busy=false;
  return async(video,authorize,outer)=>{
    if(busy||outer?.aborted)deny();
    busy=true;
    const controller=new AbortController();
    const abort=()=>controller.abort();
    outer?.addEventListener('abort',abort,{once:true});
    const timer=setTimeout(abort,110000);
    const checkAbort=()=>{if(controller.signal.aborted||outer?.aborted)deny();};
    try{
      checkAbort();requireVideoIntakeOwner(await authorize());checkAbort();
      const p=await deps.readPolicy(root);
      if(!p.ingestionEnabled)deny();
      validateVideoIntakeReference(video,p.host);
      const approval=await deps.readApproval('/etc/smm-video-intake');
      const grant=await authority.issue(p.host,Math.min(approval.expiresAt,Date.now()+110000));
      let lastOAuth=-Infinity;
      const check=async(force=false)=>{
        checkAbort();
        if(force||performance.now()-lastOAuth>=1000){
          try{requireVideoIntakeOwner(await authorize());}catch{console.error('VIDEO_GATEWAY_CHECK_FAILED oauth');deny();}
          lastOAuth=performance.now();
        }
        try{await authority.check(grant);}catch{console.error('VIDEO_GATEWAY_CHECK_FAILED policy');deny();}
        try{await approval.check();}catch{console.error('VIDEO_GATEWAY_CHECK_FAILED approval');deny();}
        checkAbort();
      };
      await check(true);
      const r=await deps.forward(video.download_url,p.host,'video/mp4',approval.approved,()=>check(),controller.signal);
      await check(true);
      if(!r||r.version!==1||r.state!=='queued'||r.decoderVerified!==false||r.publicationEnabled!==false)deny();
      return Object.freeze({state:'queued',decoderVerified:false,publicationEnabled:false});
    }catch{deny();}
    finally{clearTimeout(timer);outer?.removeEventListener('abort',abort);busy=false;}
  };
}
