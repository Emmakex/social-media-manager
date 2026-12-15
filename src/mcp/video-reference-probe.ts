// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Isolated SDK diagnostic. No download, storage, network or production registration.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { Context } from '../service/publication-service.ts';
import { reviewedDownloadTarget } from '../providers/chatgpt-image-download.ts';
import { ROUTINE_MEDIA_HOST,ROUTINE_MEDIA_UK_HOST } from '../runtime/routine-media-policy.ts';
type Access=Readonly<{context:Context;scopes:readonly string[]}>;
const reference=z.strictObject({download_url:z.string().min(1).max(8192),
  file_id:z.string().min(1).max(512),mime_type:z.string().max(128).optional(),
  file_name:z.string().max(512).optional()});
export function registerVideoReferenceProbe(server:McpServer,authorize:()=>Promise<Access>){
  server.registerTool('social_check_video_reference',{
    description:'Reference-only diagnostic for the exact MP4 attached by the user. Never invent file references. No download, storage, or publication.',
    inputSchema:z.strictObject({video:reference}),
    annotations:{readOnlyHint:true,destructiveHint:false,idempotentHint:true,openWorldHint:false},
    _meta:{'openai/fileParams':['video'],securitySchemes:[{type:'oauth2',scopes:['social:read']}]}
  },async({video})=>{
    try{
      const a=await authorize(),c=a.context;
      if(c.actorId!=='smm-owner'||c.workspaceId!=='smm-owner-workspace'||c.channel!=='mcp'||!a.scopes.includes('social:read'))throw Error('forbidden');
      if(!video.file_id.trim()||/[\x00-\x20\x7f]/.test(video.file_id))throw Error('invalid reference');
      const u=reviewedDownloadTarget(video.download_url,[new URL(video.download_url).hostname]);
      const targetClass=u.hostname===ROUTINE_MEDIA_HOST?'known-eu':u.hostname===ROUTINE_MEDIA_UK_HOST?'known-uk':'unreviewed';
      const declaredType=video.mime_type===undefined?'missing':video.mime_type==='video/mp4'?'mp4':'unsupported';
      return {content:[{type:'text' as const,text:JSON.stringify({referenceReceived:true,declaredType,targetClass,
        bytesRetrieved:false,provenanceVerified:false,publicationEnabled:false})}]};
    }catch{return {isError:true,content:[{type:'text' as const,text:'Video reference rejected or unavailable.'}]};}
  });
}
export function buildVideoReferenceProbe(authorize:()=>Promise<Access>){
  const server=new McpServer({name:'kairoseth-video-reference-probe',version:'0.3.0'});
  registerVideoReferenceProbe(server,authorize);
  return server;
}
