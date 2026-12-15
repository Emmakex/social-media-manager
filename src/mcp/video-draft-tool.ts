// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { Context } from '../service/publication-service.ts';
import type { VideoDraftExecutor } from '../service/video-draft-candidate.ts';
type Access=Readonly<{context:Context;scopes:readonly string[]}>;
export function registerVideoDraftTool(server:McpServer,authorize:()=>Promise<Access>,create:VideoDraftExecutor,signal:AbortSignal){
  server.registerTool('social_create_video_draft',{
    description:'Create a review-only LinkedIn video draft from an already validated and uploaded exact video. Supply independently known SHA-256 and size; never guess. Returns owner review URL. Does not upload or publish.',
    inputSchema:z.strictObject({title:z.string().min(1).max(400),text:z.string().min(1).max(6000),
      sha256:z.string().regex(/^[a-f0-9]{64}$/),byteLength:z.number().int().min(16).max(160*1024*1024)}),
    annotations:{readOnlyHint:false,destructiveHint:false,idempotentHint:false,openWorldHint:false},
    _meta:{securitySchemes:[{type:'oauth2',scopes:['social:read','social:draft']}]}
  },async(input)=>{
    try{
      const a=await authorize();
      if(a.context.actorId!=='smm-owner'||a.context.workspaceId!=='smm-owner-workspace'||a.context.channel!=='mcp'||
        !a.scopes.includes('social:read')||!a.scopes.includes('social:draft')||signal.aborted)throw Error('forbidden');
      const v=await create(input,authorize,signal);
      if(signal.aborted||v.publicationEnabled!==false||v.state!=='drafted')throw Error('invalid draft');
      return {content:[{type:'text' as const,text:JSON.stringify({draftId:v.draftId,planId:v.planId,expiresAt:v.expiresAt,
        reviewUrl:v.reviewUrl,state:v.state,publicationEnabled:false})}]};
    }catch{return {isError:true,content:[{type:'text' as const,text:'Video draft rejected or unavailable. Verify validated video and completed upload before continuing.'}]};}
  });
}
