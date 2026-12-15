// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Owner-only read-only MCP status adapter. No file references or publication.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { Context } from '../service/publication-service.ts';
import { requestInstalledVideoStatusCandidate } from '../runtime/video-status-transport.ts';
type Access=Readonly<{context:Context;scopes:readonly string[]}>;
export type VideoStatusReader=()=>Promise<unknown>;
function requireOwner(a:Access){
  if(a.context.actorId!=='smm-owner'||a.context.workspaceId!=='smm-owner-workspace'||
     a.context.channel!=='mcp'||!a.scopes.includes('social:read'))throw Error('forbidden');
}
export function registerVideoStatusTool(server:McpServer,authorize:()=>Promise<Access>,
  read:VideoStatusReader=requestInstalledVideoStatusCandidate){
  server.registerTool('social_get_video_status',{
    description:'Read the current video validation state. No file intake, upload or publication.',
    inputSchema:z.strictObject({}),
    annotations:{readOnlyHint:true,destructiveHint:false,idempotentHint:true,openWorldHint:false},
    _meta:{securitySchemes:[{type:'oauth2',scopes:['social:read']}]}
  },async()=>{
    try{
      requireOwner(await authorize());
      const raw=await read();
      if(!raw||typeof raw!=='object')throw Error('unavailable');
      const r=raw as Record<string,unknown>;
      if(r.version!==1||r.ingestionEnabled!==false||r.publicationEnabled!==false||
        !['idle','queued','validating','validated','failed','recovery-required'].includes(String(r.state))||
        typeof r.state!=='string')throw Error('invalid status');
      // Recheck identity after the socket call, before releasing any result.
      requireOwner(await authorize());
      return {content:[{type:'text' as const,text:JSON.stringify({state:r.state,
        ingestionEnabled:false,publicationEnabled:false})}]};
    }catch{return {isError:true,content:[{type:'text' as const,text:'Video status rejected or unavailable.'}]};}
  });
}
