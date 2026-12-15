// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Resource-server authorization policy. No authorization server or network listener here.
import type { Context } from '../service/publication-service.ts';
import { toolSpecs } from '../mcp/publication-tools.ts';
import { MEDIA_SCOPE,MEDIA_TOOL,MEDIA_SCOPES,validMediaScopes,allowedMediaTool } from './media-scope.ts';

export const toolScopes = {
  social_create_draft:'social:draft',
  social_plan_publish:'social:draft',
  social_preview_post:'social:read',
  social_apply_publish:'social:apply',
  social_get_receipt:'social:read'
} as const satisfies Record<keyof typeof toolSpecs,string>;
const multimediaToolScopes=Object.freeze({social_ingest_image:MEDIA_SCOPE,social_create_image_draft:'social:draft',social_preview_image_post:'social:read',social_get_image_receipt:'social:read',social_apply_image_publish:'social:apply',social_get_image_execution_receipt:'social:read'} as const);
export type Scope = typeof toolScopes[keyof typeof toolScopes] | typeof MEDIA_SCOPE;
export type ResourceConfig = Readonly<{resource:string;issuer:string}>;
export type Binding = Readonly<{actorId:string;workspaceId:string;enabled:boolean}>;
type Dependencies = {
  // Trusted authorization-server introspection adapter, not arbitrary client JSON.
  introspect:(token:string)=>Promise<unknown>;
  resolveBinding:(issuer:string,subject:string)=>Promise<Binding|null>;
  now?:()=>number;
  draftOnly?:boolean;
  connectionOnly?:boolean;
  fileProbe?:boolean;
  byteProbe?:boolean;
  mediaOnly?:boolean;
  retainedMediaCompatibility?:boolean;
  linkedInDraftOnly?:boolean;
  linkedInPublication?:boolean;
  integratedMedia?:boolean;
  videoReferenceProbe?:boolean;
  videoStatus?:boolean;
  videoIntake?:boolean;
  videoReview?:boolean;
  videoUpload?:boolean;
  videoPublication?:boolean;
  videoReceive?:boolean;
  videoCleanup?:boolean;
};
type Failure = {ok:false;status:401|403;challenge:string};
type Success = {ok:true;context:Context;scopes:readonly string[];compatibilityOnly?:true};
function httpsUrl(value:string) {
  const u=new URL(value);
  if(u.protocol!=='https:'||u.username||u.password||u.search||u.hash||u.href!==value)throw Error('invalid canonical HTTPS URL');
  return u;
}
function record(value:unknown):value is Record<string,unknown>{
  return !!value&&typeof value==='object'&&!Array.isArray(value);
}
const scopeSyntax=/^[\x21\x23-\x5B\x5D-\x7E]+$/;
export class McpResourcePolicy {
  #cfg:ResourceConfig;
  #deps:Dependencies;
  #metadataUrl:string;
  constructor(cfg:ResourceConfig,deps:Dependencies){
    const u=httpsUrl(cfg.resource);
    httpsUrl(cfg.issuer);
    if(u.pathname!=='/mcp')throw Error('expected /mcp resource');
    if(deps.videoCleanup===true&&!deps.videoReceive)throw Error('video cleanup requires routine mode');
    if(deps.videoReceive===true&&!deps.videoUpload)throw Error('delegated video receive requires upload mode');
    if(deps.videoPublication===true&&!deps.videoUpload)throw Error('video publication requires upload mode');
    if(deps.videoUpload===true&&!deps.videoReview)throw Error('video upload requires video review mode');
    if(deps.videoReview===true&&!deps.videoIntake)throw Error('video review requires intake mode');
    if(deps.videoIntake===true&&!deps.videoStatus)throw Error('video intake requires video status mode');
    if(deps.videoStatus===true&&(!deps.videoReferenceProbe||!deps.integratedMedia))throw Error('video status requires video reference mode');
    if(deps.videoReferenceProbe===true&&deps.integratedMedia!==true)throw Error('video reference probe requires integrated multimedia');
    if(deps.integratedMedia&&(!deps.linkedInPublication||deps.retainedMediaCompatibility||deps.mediaOnly||deps.fileProbe||deps.byteProbe))throw Error('invalid integrated multimedia policy');
    if(deps.retainedMediaCompatibility&&(deps.mediaOnly||deps.fileProbe||deps.byteProbe))throw Error('invalid compatibility mode');
    if(deps.mediaOnly&&(!deps.connectionOnly||!deps.draftOnly||deps.fileProbe||deps.byteProbe||deps.linkedInDraftOnly||deps.linkedInPublication))throw Error('invalid media mode');
    if(deps.byteProbe&&!deps.fileProbe)throw Error('byte probe requires file probe');
    if(deps.fileProbe&&(!deps.connectionOnly||!deps.draftOnly||deps.linkedInDraftOnly||deps.linkedInPublication))throw Error('invalid file probe policy');
    if(deps.linkedInDraftOnly&&(deps.connectionOnly||!deps.draftOnly))throw Error('invalid LinkedIn draft policy');
    if(deps.linkedInPublication&&(deps.linkedInDraftOnly||deps.connectionOnly||deps.draftOnly))throw Error('invalid LinkedIn execution policy');
    this.#cfg=Object.freeze({...cfg});
    this.#deps=deps;
    this.#metadataUrl=u.origin+'/.well-known/oauth-protected-resource/mcp';
  }
  get videoCleanup(){return this.#deps.videoCleanup===true;}
  get videoReceive(){return this.#deps.videoReceive===true;}
  get videoPublication(){return this.#deps.videoPublication===true;}
  get videoUpload(){return this.#deps.videoUpload===true;}
  get videoReview(){return this.#deps.videoReview===true;}
  get videoIntake(){return this.#deps.videoIntake===true;}
  get videoStatus(){return this.#deps.videoStatus===true;}
  get videoReferenceProbe(){return this.#deps.videoReferenceProbe===true;}
  get integratedMedia(){return this.#deps.integratedMedia===true;}
  get mediaOnly(){return this.#deps.mediaOnly===true;}
  get byteProbe(){return this.#deps.byteProbe===true;}
  get fileProbe(){return this.#deps.fileProbe===true;}
  get linkedInDraftOnly(){return this.#deps.linkedInDraftOnly===true;}
  get linkedInPublication(){return this.#deps.linkedInPublication===true;}
  get metadataUrl(){return this.#metadataUrl;}
  metadata(){
    return {
      resource:this.#cfg.resource,
      authorization_servers:[this.#cfg.issuer],
      scopes_supported:this.mediaOnly?[...MEDIA_SCOPES]:[...(this.fileProbe?['social:read','social:draft','social:apply']:this.#deps.connectionOnly?['social:read']:[...new Set(Object.values(toolScopes))].filter(s=>!this.#deps.draftOnly||s!=='social:apply')),...((this.#deps.retainedMediaCompatibility||this.integratedMedia)?[MEDIA_SCOPE]:[])],
      bearer_methods_supported:['header']
    };
  }
  #deny(status:401|403,required?:Scope):Failure{
    const error=status===401?'invalid_token':'insufficient_scope';
    return {ok:false,status,challenge:'Bearer resource_metadata="'+this.#metadataUrl+'", error="'+error+'"'+(required?', scope="'+required+'"':'')};
  }
  async authorize(header:string|undefined,tool?:string):Promise<Success|Failure>{
    // Initialization/discovery calls have no tool scope but still require a valid identity.
    if(this.linkedInDraftOnly&&tool!==undefined&&!['social_create_draft','social_preview_post'].includes(tool)&&!(this.#deps.retainedMediaCompatibility&&tool==='social_get_status'))return this.#deny(403);
    const videoProbeTool=(this.videoReferenceProbe&&tool==='social_check_video_reference')||(this.videoStatus&&tool==='social_get_video_status');
    const videoIntakeTool=this.videoIntake&&(tool==='social_ingest_video'||(this.videoReceive&&(tool==='social_prepare_video_receive'||tool==='social_prepare_video_receive_attachment')));
    const videoDraftTool=this.videoReview&&tool==='social_create_video_draft';
    const postScope=this.videoPublication?(tool==='social_apply_video_publish'?'social:apply':tool==='social_get_video_publication_receipt'?'social:read':undefined):undefined;
    const cleanupScope=this.videoCleanup?(tool==='social_prepare_video_cleanup'?'social:read':tool==='social_apply_video_cleanup'?'social:apply':undefined):undefined;
    const uploadScope=this.videoUpload?(tool==='social_prepare_video_upload'?'social:draft':tool==='social_start_video_upload'?'social:apply':tool==='social_get_video_upload_status'?'social:read':undefined):undefined;
    const imageTool=this.integratedMedia&&tool!==undefined&&Object.hasOwn(multimediaToolScopes,tool);
    if(this.linkedInPublication&&!imageTool&&!videoProbeTool&&!videoIntakeTool&&!videoDraftTool&&!uploadScope&&!postScope&&!cleanupScope&&tool!==undefined&&!['social_create_draft','social_preview_post','social_apply_publish','social_get_receipt'].includes(tool)&&!(this.#deps.retainedMediaCompatibility&&tool==='social_get_status'))return this.#deny(403);
    if(tool==='social_apply_publish'&&this.#deps.draftOnly)return this.#deny(403);
    if(this.#deps.connectionOnly){
      if(this.mediaOnly){if(!allowedMediaTool(tool))return this.#deny(403);}
      else if(tool!==undefined&&tool!=='social_get_status'&&!(this.fileProbe&&tool==='social_check_image_reference')&&!(this.byteProbe&&tool==='social_check_image_bytes'))return this.#deny(403);
    }else if(!imageTool&&!videoProbeTool&&!videoIntakeTool&&!videoDraftTool&&!uploadScope&&!postScope&&!cleanupScope&&tool!==undefined&&!Object.hasOwn(toolScopes,tool)&&!(this.#deps.retainedMediaCompatibility&&tool==='social_get_status'))return this.#deny(403);
    const required:Scope|undefined=cleanupScope??postScope??uploadScope??(videoDraftTool?'social:draft':videoIntakeTool?MEDIA_SCOPE:videoProbeTool?'social:read':imageTool?multimediaToolScopes[tool as keyof typeof multimediaToolScopes]:this.mediaOnly&&tool===MEDIA_TOOL?MEDIA_SCOPE:this.#deps.connectionOnly?'social:read':tool===undefined?undefined:toolScopes[tool as keyof typeof toolScopes]);
    if(typeof header!=='string'||header.length>8192||!/^Bearer [A-Za-z0-9._~+\/-]+=*$/i.test(header))return this.#deny(401);
    let claims:unknown;
    try{claims=await this.#deps.introspect(header.slice(7));}catch{return this.#deny(401);}
    const now=Math.floor((this.#deps.now??Date.now)()/1000);
    if(!record(claims)||claims.active!==true||claims.iss!==this.#cfg.issuer||
      typeof claims.sub!=='string'||!claims.sub.trim()||claims.sub.length>256||
      typeof claims.exp!=='number'||!Number.isSafeInteger(claims.exp)||claims.exp<=now||
      (claims.nbf!==undefined&&(typeof claims.nbf!=='number'||!Number.isSafeInteger(claims.nbf)||claims.nbf>now))||
      typeof claims.scope!=='string'||claims.scope.length>4096)return this.#deny(401);
    // Strict single-resource audience. Never accept a token for LinkedIn or another API.
    const audience=typeof claims.aud==='string'?[claims.aud]:claims.aud;
    if(!Array.isArray(audience)||audience.length!==1||audience[0]!==this.#cfg.resource)return this.#deny(401);
    const scopes=claims.scope.split(' ').filter(Boolean);
    if(!scopes.every(s=>scopeSyntax.test(s)))return this.#deny(401);
    const rawScopes=claims.scope.split(' ');
    const compatibilityOnly=this.#deps.retainedMediaCompatibility===true&&rawScopes.length===2&&validMediaScopes(rawScopes);
    if(this.#deps.retainedMediaCompatibility&&scopes.includes(MEDIA_SCOPE)&&!compatibilityOnly)return this.#deny(403,'social:read');
    if(compatibilityOnly&&tool!==undefined&&tool!=='social_get_status')return this.#deny(403);
    if(!compatibilityOnly&&this.#deps.retainedMediaCompatibility&&!this.#deps.connectionOnly&&tool==='social_get_status')return this.#deny(403);
    if(this.mediaOnly&&!validMediaScopes(scopes))return this.#deny(403,'social:read');
    if(!compatibilityOnly&&this.linkedInDraftOnly&&(!scopes.includes('social:read')||scopes.some(s=>!['social:read','social:draft'].includes(s))))return this.#deny(403,'social:read');
    if(!compatibilityOnly&&(this.linkedInPublication||this.fileProbe)){
      const allowed=['social:read','social:draft','social:apply',...(this.integratedMedia?[MEDIA_SCOPE]:[])];
      if(!scopes.includes('social:read')||scopes.some(s=>!allowed.includes(s))||new Set(scopes).size!==scopes.length||(this.integratedMedia&&rawScopes.length!==scopes.length)||
        (scopes.includes('social:apply')&&!scopes.includes('social:draft')))return this.#deny(403,'social:read');
    }
    if(required&&!scopes.includes(required))return this.#deny(403,required);
    let binding:Binding|null;
    try{binding=await this.#deps.resolveBinding(this.#cfg.issuer,claims.sub);}catch{return this.#deny(401);}
    if(!binding||!binding.enabled||!binding.actorId||!binding.workspaceId)return this.#deny(401);
    return {ok:true,context:Object.freeze({actorId:binding.actorId,workspaceId:binding.workspaceId,channel:'mcp'}),scopes:Object.freeze([...new Set(scopes)]),...(compatibilityOnly?{compatibilityOnly:true as const}:{})};
  }
}
