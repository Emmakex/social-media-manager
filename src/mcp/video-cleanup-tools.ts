// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { VideoCleanupService } from '../service/video-cleanup-service.ts';
import type { Context } from '../service/publication-service.ts';
type Access=Readonly<{context:Context;scopes:readonly string[]}>;
const result=(v:unknown)=>({content:[{type:'text' as const,text:JSON.stringify(v)}]});
const rejected=()=>({isError:true,content:[{type:'text' as const,text:'Local cleanup denied or uncertain. Check video status; never retry automatically.'}]});
export function registerVideoCleanupTools(server:McpServer,authorize:(tool:string)=>Promise<Access>,d:VideoCleanupService,signal:AbortSignal){
  server.registerTool('social_prepare_video_cleanup',{
    description:'Prepare owner approval to discard the current validated LOCAL temporary MP4, preserving provider posts and attempt evidence. Only on explicit user request. No deletion until independent browser approval and apply.',
    inputSchema:z.strictObject({}),annotations:{readOnlyHint:false,destructiveHint:false,idempotentHint:false,openWorldHint:false},
    _meta:{securitySchemes:[{type:'oauth2',scopes:['social:read']}]}
  },async()=>{try{const p=await d.prepare(()=>authorize('social_prepare_video_cleanup'),signal);return result({...p,reviewUrl:'https://social.kairoseth.com/owner/video/cleanup/review?planId='+p.planId});}catch{return rejected();}});
  server.registerTool('social_apply_video_cleanup',{
    description:'After explicit owner browser approval and explicit user request, discard exactly the approved local validated temporary MP4. Never delete LinkedIn posts or retry uncertain results.',
    inputSchema:z.strictObject({planId:z.string().uuid(),hash:z.string().regex(/^[a-f0-9]{64}$/)}),
    annotations:{readOnlyHint:false,destructiveHint:true,idempotentHint:false,openWorldHint:false},
    _meta:{securitySchemes:[{type:'oauth2',scopes:['social:read','social:apply']}]}
  },async(v)=>{try{return result(await d.apply(v.planId,v.hash,()=>authorize('social_apply_video_cleanup'),signal));}catch{return rejected();}});
}
