// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Dedicated multimedia MCP server; existing text and isolated modes unchanged.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { registerImageReviewTools } from './image-review-tools.ts';
import { registerImageExecutionTools } from './image-execution-tools.ts';
import { registerMediaIngestionTool } from './media-ingestion-tool.ts';
import { MEDIA_SCOPE } from '../auth/media-scope.ts';
import type { ImageExecutionAccess } from '../service/owner-image-execution-authority.ts';
type Review=Parameters<typeof registerImageReviewTools>[1];
type Execution=Parameters<typeof registerImageExecutionTools>[1];
type Media=Parameters<typeof registerMediaIngestionTool>[1];
type Dependencies=Readonly<{authorize:()=>Promise<ImageExecutionAccess>;review:Omit<Review,'authorize'>;
  execution:Omit<Execution,'authorize'>;ingest:(input:Parameters<Media>[0],authorize:()=>Promise<ImageExecutionAccess>)=>ReturnType<Media>;
  mediaChallenge:string}>;
export function registerUnifiedImageTools(server:McpServer,d:Dependencies){
  async function access(){
    const a=await d.authorize(),c=a.context,s=a.scopes;
    if(c.actorId!=='smm-owner'||c.workspaceId!=='smm-owner-workspace'||c.channel!=='mcp'||
      !Array.isArray(s)||!s.includes('social:read')||new Set(s).size!==s.length||
      s.some(x=>!['social:read','social:draft','social:apply',MEDIA_SCOPE].includes(x))||
      (s.includes('social:apply')&&!s.includes('social:draft')))throw Error('unified access denied');
    return {context:Object.freeze({...c}),scopes:Object.freeze([...s])};
  }
  async function mediaAccess(){
    const a=await access();if(!a.scopes.includes(MEDIA_SCOPE))throw Error('ingestion scope denied');
    return {context:a.context,scopes:Object.freeze(['social:read',MEDIA_SCOPE])};
  }
  async function reviewAccess(){
    const a=await access();return {context:a.context,scopes:Object.freeze(a.scopes.filter(s=>s==='social:read'||s==='social:draft'))};
  }
  async function executionAccess(){
    const a=await access();return {context:a.context,scopes:Object.freeze(a.scopes.filter(s=>s!==MEDIA_SCOPE))};
  }
  registerMediaIngestionTool(server,args=>d.ingest(args,mediaAccess),async()=>{
    try{await mediaAccess();return null;}catch{return d.mediaChallenge;}
  });
  registerImageReviewTools(server,{...d.review,authorize:reviewAccess});
  registerImageExecutionTools(server,{...d.execution,authorize:executionAccess});
}
export function buildUnifiedImageServer(d:Dependencies){
  const server=new McpServer({name:'kairoseth-social-media-manager-multimedia',version:'0.1.0'},{maxToolInputElements:64});
  registerUnifiedImageTools(server,d);return server;
}
