// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Isolated resource policy candidate. No issuer registration or public listener.
import { McpResourcePolicy,type ResourceConfig,type Binding } from './mcp-resource.ts';
export const IMAGE_EXECUTION_SCOPES=Object.freeze(['social:read','social:draft','social:apply']);
const tools=Object.freeze({
  social_apply_image_publish:'social_apply_publish',
  social_get_image_execution_receipt:'social_get_receipt'
} as const);
type Dependencies=Readonly<{introspect:(token:string)=>Promise<unknown>;resolveBinding:(issuer:string,subject:string)=>Promise<Binding|null>;now?:()=>number}>;
export function createImageExecutionOAuthPolicy(cfg:ResourceConfig&{clientId:string},d:Dependencies){
  const client=cfg.clientId;
  if(!/^[A-Za-z0-9._-]{1,128}$/.test(client))throw Error('invalid execution client');
  const inner=new McpResourcePolicy({resource:cfg.resource,issuer:cfg.issuer},{
    linkedInPublication:true,now:d.now,
    introspect:async token=>{
      const c=await d.introspect(token);
      if(!c||typeof c!=='object'||Array.isArray(c))return {active:false};
      const raw=c as Record<string,unknown>;
      if(raw.client_id!==client||(raw.azp!==undefined&&raw.azp!==client))return {active:false};
      if(typeof raw.scope!=='string'||raw.scope.length>4096)return {active:false};
      const scopes=raw.scope.split(' ');
      if(!scopes.includes('social:read')||new Set(scopes).size!==scopes.length||
        scopes.some(s=>!IMAGE_EXECUTION_SCOPES.includes(s))||
        (scopes.includes('social:apply')&&!scopes.includes('social:draft')))return {...raw,scope:'invalid-image-execution-scope'};
      return raw;
    },
    resolveBinding:async(issuer,subject)=>{
      const b=await d.resolveBinding(issuer,subject);
      return b?.enabled===true&&b.actorId==='smm-owner'&&b.workspaceId==='smm-owner-workspace'?b:null;
    }
  });
  const denied={ok:false as const,status:403 as const,challenge:'Bearer resource_metadata="'+inner.metadataUrl+'", error="insufficient_scope"'};
  return Object.freeze({metadataUrl:inner.metadataUrl,metadata:()=>inner.metadata(),
    authorize:(header:string|undefined,tool?:string)=>tool!==undefined&&!Object.hasOwn(tools,tool)?Promise.resolve(denied):
      inner.authorize(header,tool===undefined?undefined:tools[tool as keyof typeof tools])});
}
