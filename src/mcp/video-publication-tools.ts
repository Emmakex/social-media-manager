// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { VideoPublication } from '../service/video-publication.ts';
import type { Context } from '../service/publication-service.ts';
type Access=Readonly<{context:Context;scopes:readonly string[]}>;
const id=z.string().regex(/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
const result=(v:unknown)=>({content:[{type:'text' as const,text:JSON.stringify(v)}]});
const denied=()=>({isError:true,content:[{type:'text' as const,text:'Video publication denied or uncertain. Check receipt. Never retry automatically.'}]});
export function registerVideoPublicationTools(server:McpServer,authorize:(name:string)=>Promise<Access>,d:VideoPublication,signal:AbortSignal){
  server.registerTool('social_apply_video_publish',{
    description:'Publish exactly the video, title and full text independently approved by the owner in the private browser, after an explicit user request. One attempt only; never retry uncertain outcomes.',
    inputSchema:z.strictObject({draftId:id,planId:id,hash:z.string().regex(/^[a-f0-9]{64}$/)}),
    annotations:{readOnlyHint:false,destructiveHint:true,idempotentHint:false,openWorldHint:true},
    _meta:{securitySchemes:[{type:'oauth2',scopes:['social:read','social:apply']}]}
  },async(v)=>{try{return result(await d.apply(v.draftId,v.planId,v.hash,()=>authorize('social_apply_video_publish'),signal));}catch{return denied();}});
  server.registerTool('social_get_video_publication_receipt',{
    description:'Read the durable publication result. Before any attempt, an authenticated owner with social:apply may receive approval {draftId,planId,hash,expiresAt} only for a current exact browser-approved grant. This is read-only and does not authorize or perform publication. Require explicit user request before apply. Accepted means provider acknowledged, not independently verified visible. Never retry.',
    inputSchema:z.strictObject({planId:id}),
    annotations:{readOnlyHint:true,destructiveHint:false,idempotentHint:true,openWorldHint:false},
    _meta:{securitySchemes:[{type:'oauth2',scopes:['social:read']}]}
  },async(v)=>{try{return result(await d.status(v.planId,()=>authorize('social_get_video_publication_receipt')));}catch{return denied();}});
}
