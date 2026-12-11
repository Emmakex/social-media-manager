// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// New dedicated resource only. No change to existing text/media/review policies.
import { McpResourcePolicy,type ResourceConfig,type Binding } from './mcp-resource.ts';
import { MEDIA_SCOPE } from './media-scope.ts';
export const IMAGE_UNIFIED_SCOPES=Object.freeze(['social:read','social:draft','social:apply',MEDIA_SCOPE]);
const mapping=Object.freeze({
  social_ingest_image:'social_get_receipt',
  social_create_image_draft:'social_create_draft',
  social_preview_image_post:'social_preview_post',
  social_get_image_receipt:'social_get_receipt',
  social_apply_image_publish:'social_apply_publish',
  social_get_image_execution_receipt:'social_get_receipt'
} as const);
type Dependencies=Readonly<{introspect:(token:string)=>Promise<unknown>;resolveBinding:(issuer:string,subject:string)=>Promise<Binding|null>;now?:()=>number}>;
export function createImageUnifiedOAuthPolicy(raw:ResourceConfig&{clientId:string},d:Dependencies){
  const cfg=Object.freeze({resource:raw.resource,issuer:raw.issuer}),client=raw.clientId;
  if(!/^[A-Za-z0-9._-]{1,128}$/.test(client))throw Error('invalid unified client');
  // Validate configuration once. Each authorization below creates its own
  // introspection closure; never share token-derived scope state across requests.
  const baseline=new McpResourcePolicy(cfg,{linkedInPublication:true,introspect:d.introspect,resolveBinding:d.resolveBinding});
  const denied={ok:false as const,status:403 as const,challenge:'Bearer resource_metadata="'+baseline.metadataUrl+'", error="insufficient_scope"'};
  return Object.freeze({metadataUrl:baseline.metadataUrl,metadata:()=>({...baseline.metadata(),scopes_supported:[...IMAGE_UNIFIED_SCOPES]}),
    async authorize(header:string|undefined,tool?:string){
      if(tool!==undefined&&!Object.hasOwn(mapping,tool))return denied;
      let verifiedScopes:readonly string[]=[];
      const inner=new McpResourcePolicy(cfg,{linkedInPublication:true,now:d.now,
        introspect:async token=>{
          const x=await d.introspect(token);
          if(!x||typeof x!=='object'||Array.isArray(x))return {active:false};
          const c=x as Record<string,unknown>;
          if(c.client_id!==client||(c.azp!==undefined&&c.azp!==client)||typeof c.scope!=='string'||c.scope.length>4096)return {active:false};
          const scopes=c.scope.split(' ');
          if(!scopes.includes('social:read')||new Set(scopes).size!==scopes.length||scopes.some(s=>!IMAGE_UNIFIED_SCOPES.includes(s))||
            (scopes.includes('social:apply')&&!scopes.includes('social:draft')))return {...c,scope:'invalid-unified-scope'};
          verifiedScopes=Object.freeze([...scopes]);
          // The shared policy verifies issuer, single audience, lifetime,
          // binding and read/draft/apply. Media remains a separate explicit
          // scope and is never translated into an apply permission.
          return {...c,scope:scopes.filter(s=>s!==MEDIA_SCOPE).join(' ')};
        },
        resolveBinding:async(i,s)=>{
          const b=await d.resolveBinding(i,s);
          return b?.enabled===true&&b.actorId==='smm-owner'&&b.workspaceId==='smm-owner-workspace'?b:null;
        }
      });
      const result=await inner.authorize(header,tool===undefined?undefined:mapping[tool as keyof typeof mapping]);
      if(!result.ok)return result;
      if(tool==='social_ingest_image'&&!verifiedScopes.includes(MEDIA_SCOPE))return {...denied,challenge:denied.challenge+', scope="'+MEDIA_SCOPE+'"'};
      return {...result,scopes:verifiedScopes};
    }
  });
}
