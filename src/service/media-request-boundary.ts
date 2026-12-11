// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// One shared pipeline; each callback captures only its own authorization header.
import { MEDIA_SCOPE,MEDIA_TOOL,validMediaScopes } from '../auth/media-scope.ts';
import type { MediaAccess } from './media-ingestion.ts';
import type { createMediaPipeline } from './media-pipeline.ts';
type Policy={readonly mediaOnly:boolean;authorize:(header:string|undefined,tool?:string)=>Promise<{ok:false}|({ok:true}&MediaAccess)>};
export function bindMediaRequest(policy:Policy,header:string|undefined,pipeline:Pick<Awaited<ReturnType<typeof createMediaPipeline>>,'ingest'>){
  if(policy.mediaOnly!==true)throw Error('media mode required');
  return async(input:unknown)=>{
    const authorize=async()=>{
      const a=await policy.authorize(header,MEDIA_TOOL);
      if(!a.ok||!validMediaScopes(a.scopes)||!a.scopes.includes(MEDIA_SCOPE)||a.context.actorId!=='smm-owner'||a.context.workspaceId!=='smm-owner-workspace'||a.context.channel!=='mcp')throw Error('forbidden');
      return a;
    };
    try{await authorize();}catch{console.error('MEDIA_REQUEST_AUTH_REJECTED');throw Error('forbidden');}
    return pipeline.ingest(input,authorize);
  };
}
