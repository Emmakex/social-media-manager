// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Registration candidate only; do not register on the production gateway yet.
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { MEDIA_INGEST_SCOPE, MediaIngestionFailure, type createMediaIngestion } from '../service/media-ingestion.ts';
export function registerMediaIngestionTool(server:McpServer,ingest:ReturnType<typeof createMediaIngestion>,requireAuthorization:()=>Promise<string|null>){
  server.registerTool('social_ingest_image',{
    description:'Receive the exact user-attached image via the host file reference, normalize and store a private expiring asset. No publication. Never invent references; do not retry an uncertain result automatically.',
    inputSchema:z.strictObject({image:z.strictObject({download_url:z.string().min(1).max(8192),file_id:z.string().min(1).max(512),mime_type:z.enum(['image/png','image/jpeg','image/webp']).optional(),file_name:z.string().max(512).optional()}),alt_text:z.string().max(1000)}),
    annotations:{readOnlyHint:false,destructiveHint:false,idempotentHint:false,openWorldHint:true},
    _meta:{'openai/fileParams':['image'],securitySchemes:[{type:'oauth2',scopes:['social:read',MEDIA_INGEST_SCOPE]}]}
  },async(args)=>{
    try{
      const challenge=await requireAuthorization();
      if(challenge!==null){console.error('MEDIA_TOOL_AUTH_CHALLENGE');return {isError:true,content:[{type:'text' as const,text:'OAuth authorization required for media ingestion.'}],_meta:{'mcp/www_authenticate':[challenge]}};}
      return {content:[{type:'text' as const,text:JSON.stringify(await ingest(args))}]};
    }
    catch(error){console.error('MEDIA_TOOL_REJECTED');const stage=error instanceof MediaIngestionFailure?error.stage:'ENTRY';return {isError:true,content:[{type:'text' as const,text:'Image ingestion unavailable or rejected. Stage: '+stage+'. Do not retry automatically.'}]};}
  });
}
