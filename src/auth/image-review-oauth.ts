// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Isolated image review OAuth resource candidate. No production issuer registration.
// Reuse strict single-audience introspection validation without extending public modes.
import { McpResourcePolicy,type Binding } from './mcp-resource.ts';

export const IMAGE_REVIEW_RESOURCE='https://image-review.example.test/mcp';
export const IMAGE_REVIEW_ISSUER='https://issuer.example.test/realms/smm-review';
export const IMAGE_REVIEW_KEYCLOAK_ISSUER='https://localhost:18443/realms/smm-review';
export const IMAGE_REVIEW_CLIENT='smm-image-review-lab';
export const IMAGE_REVIEW_SCOPES=Object.freeze(['social:read','social:draft']);
const tools=Object.freeze({
  social_create_image_draft:'social_create_draft',
  social_preview_image_post:'social_preview_post',
  social_get_image_receipt:'social_preview_post'
} as const);
type Dependencies={
  introspect:(token:string)=>Promise<unknown>;
  resolveBinding:(issuer:string,subject:string)=>Promise<Binding|null>;
  now?:()=>number;
  keycloakLab?:true;
};

export function createImageReviewOAuthPolicy(d:Dependencies){
  if(d.keycloakLab&&(process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted'||process.env.SMM_IMAGE_ISSUER_LAB!=='1'))throw Error('real issuer fixture is CI-only');
  const issuer=d.keycloakLab?IMAGE_REVIEW_KEYCLOAK_ISSUER:IMAGE_REVIEW_ISSUER;
  const inner=new McpResourcePolicy({resource:IMAGE_REVIEW_RESOURCE,issuer},{
    draftOnly:true,linkedInDraftOnly:true,now:d.now,
    introspect:async token=>{
      const c=await d.introspect(token);
      if(!c||typeof c!=='object'||Array.isArray(c))return {active:false};
      const raw=c as Record<string,unknown>;
      // Explicit lab client binding. Real issuer claim shape must be certified separately.
      if(raw.client_id!==IMAGE_REVIEW_CLIENT||
        (raw.azp!==undefined&&raw.azp!==IMAGE_REVIEW_CLIENT))return {active:false};
      if(typeof raw.scope!=='string'||raw.scope.length>4096)return {active:false};
      const scopes=raw.scope.split(' ');
      if(!scopes.includes('social:read')||new Set(scopes).size!==scopes.length||
        scopes.some(s=>!IMAGE_REVIEW_SCOPES.includes(s))){
        // Preserve invalid-scope semantics through the shared policy; do not normalize
        // repeated or empty scope elements into a broader valid grant.
        return {...raw,scope:'invalid-image-review-scope'};
      }
      return raw;
    },
    resolveBinding:async(issuer,subject)=>{
      const b=await d.resolveBinding(issuer,subject);
      return b?.enabled===true&&b.actorId==='smm-owner'&&b.workspaceId==='smm-owner-workspace'?b:null;
    }
  });
  const denied={ok:false as const,status:403 as const,challenge:'Bearer resource_metadata="'+inner.metadataUrl+'", error="insufficient_scope"'};
  return Object.freeze({
    metadataUrl:inner.metadataUrl,
    metadata:()=>inner.metadata(),
    async authorize(header:string|undefined,tool?:string){
      if(tool!==undefined&&!Object.hasOwn(tools,tool))return denied;
      return inner.authorize(header,tool===undefined?undefined:tools[tool as keyof typeof tools]);
    }
  });
}
