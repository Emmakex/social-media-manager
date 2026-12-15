// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { MEDIA_SCOPE } from '../auth/media-scope.ts';
import type { Context } from '../service/publication-service.ts';
import type { VideoReceiveService } from '../service/video-receive-service.ts';
type Access=Readonly<{context:Context;scopes:readonly string[]}>;
export function registerVideoReceiveTool(server:McpServer,authorize:()=>Promise<Access>,d:Pick<VideoReceiveService,'prepare'>,signal:AbortSignal){
  server.registerTool('social_prepare_video_receive',{
    description:'Prepare one private receive-only owner approval for independently known SHA-256 and exact bytes of an attached MP4. No download or LinkedIn operation. Never guess the digest. After browser approval call social_ingest_video once with the real attachment.',
    inputSchema:z.strictObject({sha256:z.string().regex(/^[a-f0-9]{64}$/),byteLength:z.number().int().min(16).max(160*1024*1024)}),
    annotations:{readOnlyHint:false,destructiveHint:false,idempotentHint:false,openWorldHint:false},
    _meta:{securitySchemes:[{type:'oauth2',scopes:['social:read',MEDIA_SCOPE]}]}
  },async(v)=>{try{
    const p=await d.prepare(v,authorize,signal);
    return {content:[{type:'text' as const,text:JSON.stringify({...p,reviewUrl:'https://social.kairoseth.com/owner/video/receive/review?planId='+p.planId})}]};
  }catch{return {isError:true,content:[{type:'text' as const,text:'Video receive preparation denied or slot occupied. Check status.'}]};}});
}
