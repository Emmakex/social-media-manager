// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import { checkAuthorizationEntry } from '../auth/authorization-entry.ts';
import { MEDIA_SCOPE,MEDIA_SCOPES,validMediaScopeString } from '../auth/media-scope.ts';
export const origin='https://social.kairoseth.com';
export const resource=origin+'/mcp';
export const issuer=origin+'/realms/smm';
export const clientId='smm-chatgpt';
const realm='/realms/smm';
const oidc=realm+'/protocol/openid-connect/';
export const metadataPath='/.well-known/oauth-protected-resource/mcp';
export const asMetadataPath='/.well-known/oauth-authorization-server/realms/smm';
export const authorizationPath=oidc+'auth';
export const tokenPath=oidc+'token';
export const revocationPath=oidc+'revoke';
export const introspectionPath=oidc+'token/introspect';
export function validCallback(s:string){return /^https:\/\/chatgpt\.com\/connector\/oauth\/[A-Za-z0-9_-]+$/.test(s);}
export type ConnectionMode='status'|'drafts'|'publication'|'media'|'multimedia';
export function isRetainedMediaGrant(scope:string|null){return typeof scope==='string'&&scope.split(' ').length===2&&validMediaScopeString(scope);}
function allowedScope(scope:string|null,mode:ConnectionMode,fileProbe=false,compatibility=false){
  // Probe accepts existing OAuth grants, never publication operations.
  if(fileProbe&&mode!=='status')return false;
  if(fileProbe)mode='publication';
  if(mode==='media')return validMediaScopeString(scope);
  if(mode==='multimedia'){
    const s=scope?.split(' ')??[];
    return s.includes('social:read')&&new Set(s).size===s.length&&s.every(x=>['social:read','social:draft','social:apply',MEDIA_SCOPE].includes(x))&&(!s.includes('social:apply')||s.includes('social:draft'));
  }
  if(compatibility&&!fileProbe&&isRetainedMediaGrant(scope))return true;
  if(scope==='social:read')return true;
  if(mode==='status'||scope===null)return false;
  const scopes=scope.split(' ');
  if(new Set(scopes).size!==scopes.length||!scopes.includes('social:read')||!scopes.includes('social:draft'))return false;
  return scopes.length===2||mode==='publication'&&scopes.length===3&&scopes.includes('social:apply');
}
export function authorizationMetadata(mode:ConnectionMode='status',fileProbe=false,compatibility=false){
  if(fileProbe&&mode!=='status')throw Error('invalid probe mode');
  return {issuer,authorization_endpoint:origin+authorizationPath,token_endpoint:origin+tokenPath,
    revocation_endpoint:origin+revocationPath,scopes_supported:mode==='media'?[...MEDIA_SCOPES]:[...(mode==='publication'||mode==='multimedia'||fileProbe?['social:read','social:draft','social:apply']:mode==='drafts'?['social:read','social:draft']:['social:read']),...((mode==='multimedia'||compatibility&&!fileProbe)?[MEDIA_SCOPE]:[])],
    response_types_supported:['code'],grant_types_supported:['authorization_code','refresh_token'],
    token_endpoint_auth_methods_supported:['client_secret_basic'],
    revocation_endpoint_auth_methods_supported:['client_secret_basic'],code_challenge_methods_supported:['S256']};
}
export type Route={target:'mcp'|'issuer'|'metadata';path:string;kind?:'token'|'revoke'|'login'};
export function selectRoute(method:string,url:string,callback:string,mode:ConnectionMode='status',fileProbe=false,compatibility=false):Route|null{
  if(url.length>8192||!url.startsWith('/')||url.startsWith('//')||/[\r\n\\#]/.test(url))return null;
  let u:URL;try{u=new URL(url,origin);}catch{return null;}
  if(u.origin!==origin||u.pathname!==url.split('?')[0])return null;
  const p=u.pathname;
  if((p==='/mcp'&&['POST','GET','DELETE'].includes(method)||p===metadataPath&&method==='GET')&&!u.search)return {target:'mcp',path:p};
  if(method==='GET'&&p===asMetadataPath&&!u.search)return {target:'metadata',path:p};
  if(method==='GET'&&p===authorizationPath){
    if(checkAuthorizationEntry(u.searchParams,resource,clientId,callback)!==null||!allowedScope(u.searchParams.get('scope'),mode,fileProbe,compatibility))return null;
    return {target:'issuer',path:p+u.search};
  }
  if(method==='GET'&&p===realm+'/.well-known/openid-configuration'&&!u.search)return {target:'issuer',path:p};
  if(method==='GET'&&p===oidc+'certs'&&!u.search)return {target:'issuer',path:p};
  if(method==='GET'&&/^\/resources\/[A-Za-z0-9_./-]+$/.test(p)&&p.split('/').every(s=>s!=='.'&&s!=='..'))return {target:'issuer',path:p+u.search};
  if(method==='POST'&&p===realm+'/login-actions/authenticate')return {target:'issuer',path:p+u.search,kind:'login'};
  if(method==='POST'&&p===tokenPath&&!u.search)return {target:'issuer',path:p,kind:'token'};
  if(method==='POST'&&p===revocationPath&&!u.search)return {target:'issuer',path:p,kind:'revoke'};
  return null;
}
export function validOAuthForm(kind:'token'|'revoke',body:string,callback:string,authorization:string|undefined,mode:ConnectionMode='status',fileProbe=false,compatibility=false){
  if(!authorization||!/^Basic [A-Za-z0-9+/]+={0,2}$/i.test(authorization))return false;
  const p=new URLSearchParams(body);const grant=p.get('grant_type');
  const keys=kind==='revoke'?['token','token_type_hint','client_id']:
    grant==='authorization_code'?['grant_type','code','code_verifier','redirect_uri','resource','client_id']:
    grant==='refresh_token'?['grant_type','refresh_token','resource','client_id','scope']:[];
  if(!keys.length||[...p.keys()].some(k=>!keys.includes(k)||p.getAll(k).length!==1))return false;
  if(p.has('client_id')&&p.get('client_id')!==clientId)return false;
  try{
    const basic=Buffer.from(authorization.slice(6),'base64').toString('utf8');const i=basic.indexOf(':');
    if(i<1||decodeURIComponent(basic.slice(0,i).replace(/\+/g,' '))!==clientId||!basic.slice(i+1))return false;
  }catch{return false;}
  if(kind==='revoke')return !!p.get('token')&&(!p.has('token_type_hint')||['access_token','refresh_token'].includes(p.get('token_type_hint')!));
  if(grant==='authorization_code')return p.get('resource')===resource&&!!p.get('code')&&p.get('redirect_uri')===callback&&/^[A-Za-z0-9._~-]{43,128}$/.test(p.get('code_verifier')??'');
  return (!p.has('resource')||p.get('resource')===resource)&&!!p.get('refresh_token')&&(!p.has('scope')||allowedScope(p.get('scope'),mode,fileProbe,compatibility));
}
