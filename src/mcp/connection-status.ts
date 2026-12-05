// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Only reachable after the transport has authenticated and required social:read.
// No DB, identity details, network calls, secrets or publication operations.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';

export function buildConnectionStatusServer(mediaOnly=false){
  const server=new McpServer({name:'kairoseth-social-media-connection',version:'0.1.0'},mediaOnly?{maxToolInputElements:64}:undefined);
  server.registerTool('social_get_status',{
    description:'Verify the authenticated Social Media Manager connection. No account data or publication access.',
    inputSchema:z.strictObject({}),
    outputSchema:z.object({service:z.literal('social-media-manager'),mode:z.literal('connection-check'),publicationEnabled:z.literal(false)}),
    annotations:{readOnlyHint:true,destructiveHint:false,idempotentHint:true,openWorldHint:false},
    _meta:{securitySchemes:[{type:'oauth2',scopes:['social:read']}]}
  },async()=>{
    const result={service:'social-media-manager',mode:'connection-check',publicationEnabled:false};
    return {structuredContent:result,content:[{type:'text' as const,text:JSON.stringify(result)}]};
  });
  return server;
}
