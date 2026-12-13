// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Owner-only MCP adapter. Receive and queue only, never publish.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { MEDIA_SCOPE } from '../auth/media-scope.ts';
import { requireVideoIntakeOwner,type VideoIntakeExecutor } from '../service/video-intake-executor.ts';
import type { Context } from '../service/publication-service.ts';
type Access=Readonly<{context:Context;scopes:readonly string[]}>;
export function registerVideoIntakeTool(server:McpServer,authorize:()=>Promise<Access>,execute:VideoIntakeExecutor,signal?:AbortSignal){
  server.registerTool('social_ingest_video',{
    description:'Receive the exact user-attached MP4 into the private validation queue, only with independently approved size and SHA-256. Never invent file references. Does not publish or upload to LinkedIn.',
    inputSchema:z.strictObject({video:z.strictObject({download_url:z.string().min(1).max(8192),
      file_id:z.string().min(1).max(512),mime_type:z.literal('video/mp4'),file_name:z.string().max(512).optional()})}),
    annotations:{readOnlyHint:false,destructiveHint:false,idempotentHint:false,openWorldHint:true},
    _meta:{'openai/fileParams':['video'],securitySchemes:[{type:'oauth2',scopes:['social:read',MEDIA_SCOPE]}]}
  },async({video})=>{
    try{
      if(signal?.aborted)throw Error('closed');
      requireVideoIntakeOwner(await authorize());
      const raw=await execute(video,authorize,signal);
      if(!raw||typeof raw!=='object')throw Error('unavailable');
      const r=raw as Record<string,unknown>;
      if(r.state!=='queued'||r.decoderVerified!==false||r.publicationEnabled!==false)throw Error('invalid receipt');
      requireVideoIntakeOwner(await authorize());
      if(signal?.aborted)throw Error('closed');
      return {content:[{type:'text' as const,text:JSON.stringify({state:'queued',decoderVerified:false,publicationEnabled:false})}]};
    }catch{return {isError:true,content:[{type:'text' as const,text:'Video intake rejected or unavailable. Check video status before any further operation.'}]};}
  });
}
