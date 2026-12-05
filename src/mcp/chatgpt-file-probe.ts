// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Isolated diagnostics. Reference check never fetches; digest check requires private config.
// A well-shaped reference is NOT proof of provenance, access or image validity.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { Context } from '../service/publication-service.ts';
import type { ByteProbe } from '../service/chatgpt-byte-probe.ts';
import { reviewedDownloadTarget } from '../providers/chatgpt-image-download.ts';
const imageSchema=z.strictObject({
  download_url:z.string().min(1).max(8192),
  file_id:z.string().min(1).max(512),
  mime_type:z.string().max(128).optional(),
  file_name:z.string().max(512).optional()
});
type Access=Readonly<{context:Context;scopes:readonly string[]}>;
export function buildChatGPTFileProbe(authorize:()=>Promise<Access>,bytes?:ByteProbe){
  const server=new McpServer({name:'kairoseth-chatgpt-file-probe',version:'0.1.0'});
  registerChatGPTFileProbe(server,authorize,bytes);
  return server;
}
export function registerChatGPTFileProbe(server:McpServer,authorize:()=>Promise<Access>,bytes?:ByteProbe){
  const owner=async()=>{const a=await authorize(),c=a.context;if(c.actorId!=='smm-owner'||c.workspaceId!=='smm-owner-workspace'||c.channel!=='mcp'||!a.scopes.includes('social:read'))throw Error('forbidden');};
  server.registerTool('social_check_image_reference',{
    description:'Diagnostic only: check whether ChatGPT supplies a file reference for the exact image selected by the user or generated in this conversation. Use the actual host-provided file parameter; never invent a file ID or URL. No download, storage or publication.',
    inputSchema:z.strictObject({image:imageSchema}),
    annotations:{readOnlyHint:true,destructiveHint:false,idempotentHint:true,openWorldHint:false},
    _meta:{'openai/fileParams':['image'],securitySchemes:[{type:'oauth2',scopes:['social:read']}]}
  },async({image})=>{
    try{
      await owner();
      const u=new URL(image.download_url);
      if(u.protocol!=='https:'||u.username||u.password||u.hash||/[\x00-\x20\x7f\\]/.test(image.download_url))throw Error('invalid reference');
      const mime=image.mime_type==='image/png'||image.mime_type==='image/jpeg'||image.mime_type==='image/webp'?image.mime_type:null;
      let downloadHost:string|null=null;
      try{downloadHost=reviewedDownloadTarget(image.download_url,[u.hostname]).hostname;}catch{}
      const result={referenceReceived:true,declaredImageMime:mime,downloadHost,bytesRetrieved:false,provenanceVerified:false,publicationEnabled:false};
      return {content:[{type:'text' as const,text:JSON.stringify(result)}]};
    }catch{return {isError:true,content:[{type:'text' as const,text:'Image reference rejected or unavailable.'}]};}
  });
  if(bytes)server.registerTool('social_check_image_bytes',{
    description:'Explicit digest-only diagnostic for an exact host-supplied image reference. Requires owner-configured temporary destination. Retrieves bytes in memory, returns size and SHA-256, never stores or publishes. Never invent file references.',
    inputSchema:z.strictObject({image:imageSchema}),
    annotations:{readOnlyHint:true,destructiveHint:false,idempotentHint:true,openWorldHint:true},
    _meta:{'openai/fileParams':['image'],securitySchemes:[{type:'oauth2',scopes:['social:read']}]}
  },async({image})=>{
    try{await owner();const result=await bytes(image.download_url,image.mime_type);return {content:[{type:'text' as const,text:JSON.stringify(result)}]};}
    catch{return {isError:true,content:[{type:'text' as const,text:'Image byte diagnostic rejected or unavailable.'}]};}
  });
}
