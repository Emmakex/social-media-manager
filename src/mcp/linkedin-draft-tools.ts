// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { Context } from '../service/publication-service.ts';
import type { LinkedInDraftService } from '../service/linkedin-drafts.ts';
import type { LinkedInApprovalService } from '../service/linkedin-approval.ts';
export function buildLinkedInDraftServer(service:LinkedInDraftService,context:Context,execution?:LinkedInApprovalService){
  if(execution&&!execution.executionEnabled)throw Error('execution gate required');
  const server=new McpServer({name:'kairoseth-social-media-manager',version:'0.2.0'});
  const result=async(fn:()=>Promise<unknown>)=>{try{return {content:[{type:'text' as const,text:JSON.stringify(await fn())}]};}
    catch{return {isError:true,content:[{type:'text' as const,text:'Draft operation rejected or unavailable.'}]};}};
  const id=z.string().uuid();
  server.registerTool('social_create_draft',{description:'Create a private LinkedIn text draft and immutable preview. Does not publish. Owner approval is separate.',inputSchema:z.strictObject({text:z.string().min(1).max(6000)}),annotations:{readOnlyHint:false,destructiveHint:false,idempotentHint:false,openWorldHint:false},
    _meta:{securitySchemes:[{type:'oauth2',scopes:['social:draft']}]}},({text})=>result(()=>service.create(context,text)));
  server.registerTool('social_preview_post',{description:'Read the exact private LinkedIn draft preview and its expiration. No posting or approval.',inputSchema:z.strictObject({draftId:id,planId:id}),annotations:{readOnlyHint:true,destructiveHint:false,idempotentHint:true,openWorldHint:false},
    _meta:{securitySchemes:[{type:'oauth2',scopes:['social:read']}]}},({draftId,planId})=>result(()=>service.preview(context,draftId,planId)));
  if(execution){
    server.registerTool('social_apply_publish',{description:'Publish exact owner-approved, unexpired LinkedIn text once. Only after explicit independent browser approval and a user request to publish. Never retry ambiguous outcomes.',inputSchema:z.strictObject({draftId:id,planId:id,hash:z.string().regex(/^[a-f0-9]{64}$/)}),annotations:{readOnlyHint:false,destructiveHint:true,idempotentHint:false,openWorldHint:true},
      _meta:{securitySchemes:[{type:'oauth2',scopes:['social:read','social:draft','social:apply']}]}},({draftId,planId,hash})=>result(()=>execution.apply(context,draftId,planId,hash)));
    server.registerTool('social_get_receipt',{description:'Read the durable approval or submission receipt. An accepted receipt is not independent verification. Never resubmit unknown or submitting states.',inputSchema:z.strictObject({draftId:id,planId:id}),annotations:{readOnlyHint:true,destructiveHint:false,idempotentHint:true,openWorldHint:false},
      _meta:{securitySchemes:[{type:'oauth2',scopes:['social:read']}]}},({draftId,planId})=>result(()=>execution.receipt(context,draftId,planId)));
  }
  return server;
}
