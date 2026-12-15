// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { MEDIA_SCOPE } from '../auth/media-scope.ts';
import type { Context } from '../service/publication-service.ts';
import type { VideoReceiveService } from '../service/video-receive-service.ts';
type Access=Readonly<{context:Context;scopes:readonly string[]}>;
export function registerVideoReceiveTool(server:McpServer,authorize:(tool:string)=>Promise<Access>,d:Pick<VideoReceiveService,'prepare'|'prepareAttachment'>,signal:AbortSignal){
  server.registerTool('social_prepare_video_receive',{
    description:'Prepare one private receive-only owner approval for independently known SHA-256 and exact bytes of an attached MP4. No download or LinkedIn operation. Never guess the digest. After browser approval call social_ingest_video once with the real attachment.',
    inputSchema:z.strictObject({sha256:z.string().regex(/^[a-f0-9]{64}$/),byteLength:z.number().int().min(16).max(160*1024*1024)}),
    annotations:{readOnlyHint:false,destructiveHint:false,idempotentHint:false,openWorldHint:false},
    _meta:{securitySchemes:[{type:'oauth2',scopes:['social:read',MEDIA_SCOPE]}]}
  },async(v)=>{try{
    const p=await d.prepare(v,()=>authorize('social_prepare_video_receive'),signal);
    return {content:[{type:'text' as const,text:JSON.stringify({...p,reviewUrl:'https://social.kairoseth.com/owner/video/receive/review?planId='+p.planId})}]};
  }catch{return {isError:true,content:[{type:'text' as const,text:'Video receive preparation denied or slot occupied. Check status.'}]};}});

  server.registerTool('social_prepare_video_receive_attachment',{
    description:'Only on explicit user request, read the attached MP4 from the allowed host to calculate SHA-256 and length without retaining a copy, then prepare private receive-only approval. No broker storage or LinkedIn transfer. Never invent file references. After browser approval call social_ingest_video once with the same attachment.',
    inputSchema:z.strictObject({video:z.strictObject({download_url:z.string().min(1).max(8192),file_id:z.string().min(1).max(512),mime_type:z.literal('video/mp4'),file_name:z.string().max(512).optional()})}),
    annotations:{readOnlyHint:false,destructiveHint:false,idempotentHint:false,openWorldHint:true},
    _meta:{'openai/fileParams':['video'],securitySchemes:[{type:'oauth2',scopes:['social:read',MEDIA_SCOPE]}]}
  },async({video})=>{try{
    const p=await d.prepareAttachment(video,()=>authorize('social_prepare_video_receive_attachment'),signal);
    return {content:[{type:'text' as const,text:JSON.stringify({...p,reviewUrl:'https://social.kairoseth.com/owner/video/receive/review?planId='+p.planId})}]};
  }catch{return {isError:true,content:[{type:'text' as const,text:'Attachment identification denied or unavailable. Check status.'}]};}});
}
