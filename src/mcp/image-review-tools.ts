// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Isolated SDK candidate: no HTTP listener, upload, approve or apply tool.
// Caller must resolve identity and current scopes from verified OAuth on every request.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { Context } from '../service/publication-service.ts';
import type { LinkedInImageDraftService } from '../service/linkedin-image-drafts.ts';
import type { OwnerImageApprovalService } from '../service/owner-image-approval.ts';
type Access=Readonly<{context:Context;scopes:readonly string[]}>;
type Dependencies={drafts:Pick<LinkedInImageDraftService,'create'|'preview'>;reviews:Pick<OwnerImageApprovalService,'receipt'>;authorize:()=>Promise<Access>};
const id=z.string().regex(/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
export function registerImageReviewTools(server:McpServer,d:Dependencies){
  const run=async(scope:string,fn:(context:Context)=>Promise<unknown>)=>{
    try{
      const a=await d.authorize(),c=a.context;
      if(c.actorId!=='smm-owner'||c.workspaceId!=='smm-owner-workspace'||c.channel!=='mcp'||!a.scopes.includes(scope))throw Error('forbidden');
      const context=Object.freeze({actorId:c.actorId,workspaceId:c.workspaceId,channel:c.channel});
      return {content:[{type:'text' as const,text:JSON.stringify(await fn(context))}]};
    }catch{return {isError:true,content:[{type:'text' as const,text:'Image review operation rejected or unavailable.'}]};}
  };
  server.registerTool('social_create_image_draft',{
    description:'Create a private review-only LinkedIn image draft from an existing privately ingested asset ID and text. Does not upload, approve or publish. Asset must already exist.',
    inputSchema:z.strictObject({text:z.string().min(1).max(6000),assetId:id}),
    annotations:{readOnlyHint:false,destructiveHint:false,idempotentHint:false,openWorldHint:false},
    _meta:{securitySchemes:[{type:'oauth2',scopes:['social:draft']}]}
  },({text,assetId})=>run('social:draft',c=>d.drafts.create(c,text,assetId)));
  server.registerTool('social_preview_image_post',{
    description:'Read the exact review-only image draft text, image metadata and expiry. Does not return image bytes, approve or publish.',
    inputSchema:z.strictObject({draftId:id,planId:id}),
    annotations:{readOnlyHint:true,destructiveHint:false,idempotentHint:true,openWorldHint:false},
    _meta:{securitySchemes:[{type:'oauth2',scopes:['social:read']}]}
  },({draftId,planId})=>run('social:read',c=>d.drafts.preview(c,draftId,planId)));
  server.registerTool('social_get_image_receipt',{
    description:'Read durable image review evidence. A review receipt is never publication authorization or evidence of provider acceptance.',
    inputSchema:z.strictObject({draftId:id,planId:id}),
    annotations:{readOnlyHint:true,destructiveHint:false,idempotentHint:true,openWorldHint:false},
    _meta:{securitySchemes:[{type:'oauth2',scopes:['social:read']}]}
  },({draftId,planId})=>run('social:read',c=>d.reviews.receipt(c,draftId,planId)));
}
export function buildImageReviewServer(d:Dependencies){
  const server=new McpServer({name:'kairoseth-social-media-manager-image-review',version:'0.1.0'},{maxToolInputElements:64});
  registerImageReviewTools(server,d);
  return server;
}
