// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Isolated SDK composition only. Not a public gateway mode or OAuth grant.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { requireImageExecutionAccess,type ImageExecutionAccess,type ImageExecutionRequest } from '../service/owner-image-execution-authority.ts';
import type { ImageExecutionLedger } from '../storage/image-execution-ledger.ts';
type Dependencies=Readonly<{authorize:()=>Promise<ImageExecutionAccess>;
  // Must create a per-request execution coordinator using the SAME fresh
  // authorize adapter at every checkpoint, not a cached initial context.
  apply:(q:ImageExecutionRequest,authorize:()=>Promise<ImageExecutionAccess>)=>Promise<unknown>;
  ledger:Pick<ImageExecutionLedger,'receipt'>}>;
const id=z.string().regex(/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
export function registerImageExecutionTools(server:McpServer,d:Dependencies){
  const run=async(apply:boolean,fn:()=>Promise<unknown>)=>{
    try{requireImageExecutionAccess(await d.authorize(),apply);return {content:[{type:'text' as const,text:JSON.stringify(await fn())}]};}
    catch{return {isError:true,content:[{type:'text' as const,text:'Image execution unavailable or uncertain. Check the receipt; do not retry automatically.'}]};}
  };
  server.registerTool('social_apply_image_publish',{
    description:'Create at most one PUBLIC LinkedIn image post for an exact existing owner-authorized plan. Independent owner execution authorization required. Never retry; consult execution receipt if uncertain.',
    inputSchema:z.strictObject({draftId:id,planId:id,hash:z.string().regex(/^[a-f0-9]{64}$/)}),
    annotations:{readOnlyHint:false,destructiveHint:true,idempotentHint:false,openWorldHint:true},
    _meta:{securitySchemes:[{type:'oauth2',scopes:['social:read','social:draft','social:apply']}]}
  },q=>run(true,()=>d.apply(Object.freeze({...q}),d.authorize)));
  server.registerTool('social_get_image_execution_receipt',{
    description:'Read the durable redacted execution receipt. A provider acceptance is not visual verification. Never creates or repeats a publication.',
    inputSchema:z.strictObject({draftId:id,planId:id}),
    annotations:{readOnlyHint:true,destructiveHint:false,idempotentHint:true,openWorldHint:false},
    _meta:{securitySchemes:[{type:'oauth2',scopes:['social:read']}]}
  },q=>run(false,()=>d.ledger.receipt('smm-owner-workspace',q.draftId,q.planId)));
}
export function buildImageExecutionServer(d:Dependencies){
  const server=new McpServer({name:'kairoseth-social-media-manager-image-execution',version:'0.1.0'},{maxToolInputElements:64});
  registerImageExecutionTools(server,d);
  return server;
}
