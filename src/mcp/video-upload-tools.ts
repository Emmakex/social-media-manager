// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { createVideoUploadApprovalService } from '../service/video-upload-approval-service.ts';
import type { VideoUploadJobs } from '../service/video-upload-jobs.ts';
import type { Context } from '../service/publication-service.ts';
type Access=Readonly<{context:Context;scopes:readonly string[]}>;
export type VideoUploadTools=Readonly<{prepare:ReturnType<typeof createVideoUploadApprovalService>['prepare'];jobs:VideoUploadJobs}>;
const uuid=z.string().regex(/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/),hash=z.string().regex(/^[a-f0-9]{64}$/);
const result=(v:unknown)=>({content:[{type:'text' as const,text:JSON.stringify(v)}]});
const rejected=()=>({isError:true,content:[{type:'text' as const,text:'Video upload request denied or uncertain. Check status; do not retry automatically.'}]});
export function registerVideoUploadTools(server:McpServer,authorize:(tool:string)=>Promise<Access>,d:VideoUploadTools,signal:AbortSignal){
  server.registerTool('social_prepare_video_upload',{
    description:'Prepare an upload-only owner approval for the exact validated original. Independently known SHA-256 and length required. No LinkedIn transfer or post.',
    inputSchema:z.strictObject({sha256:hash,byteLength:z.number().int().min(16).max(160*1024*1024)}),
    annotations:{readOnlyHint:false,destructiveHint:false,idempotentHint:false,openWorldHint:false},
    _meta:{securitySchemes:[{type:'oauth2',scopes:['social:read','social:draft']}]}
  },async(v)=>{try{
    const p=await d.prepare(v,()=>authorize('social_prepare_video_upload'),signal);
    return result({...p,reviewUrl:'https://social.kairoseth.com/owner/video/upload/review?planId='+p.planId});
  }catch{return rejected();}});
  server.registerTool('social_start_video_upload',{
    description:'Start exactly one upload-only job after independent owner browser authorization and explicit user request. No publication. Never retry ambiguous outcomes; check status.',
    inputSchema:z.strictObject({planId:uuid,hash}),
    annotations:{readOnlyHint:false,destructiveHint:true,idempotentHint:false,openWorldHint:true},
    _meta:{securitySchemes:[{type:'oauth2',scopes:['social:read','social:draft','social:apply']}]}
  },async({planId,hash})=>{try{return result(await d.jobs.start(planId,hash,()=>authorize('social_start_video_upload'),signal));}catch{return rejected();}});
  server.registerTool('social_get_video_upload_status',{
    description:'Read durable upload job status. Unknown or stopped is never permission to retry; processing is not provider availability. No publication.',
    inputSchema:z.strictObject({planId:uuid}),
    annotations:{readOnlyHint:true,destructiveHint:false,idempotentHint:true,openWorldHint:false},
    _meta:{securitySchemes:[{type:'oauth2',scopes:['social:read']}]}
  },async({planId})=>{try{return result(await d.jobs.status(planId,()=>authorize('social_get_video_upload_status')));}catch{return rejected();}});
}
