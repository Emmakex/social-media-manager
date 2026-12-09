// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Fixed multimedia OAuth routes. No administrative or introspection ingress.
import { checkAuthorizationEntry } from '../auth/authorization-entry.ts';
import { IMAGE_UNIFIED_SCOPES } from '../auth/image-unified-oauth.ts';
import { IMAGE_UNIFIED_CLIENT,IMAGE_UNIFIED_ISSUER } from './image-unified-config.ts';
import { IMAGE_UNIFIED_ORIGIN,IMAGE_UNIFIED_RESOURCE } from './image-unified-routing.ts';
const realm='/realms/smm-multimedia',oidc=realm+'/protocol/openid-connect/';
export const MULTIMEDIA_AS_METADATA='/.well-known/oauth-authorization-server'+realm;
export const MULTIMEDIA_AUTH=oidc+'auth',MULTIMEDIA_TOKEN=oidc+'token',MULTIMEDIA_REVOKE=oidc+'revoke';
export function validMultimediaScopes(scope:string|null){
  if(scope===null)return false;
  const s=scope.split(' ');
  return s.includes('social:read')&&new Set(s).size===s.length&&s.every(x=>IMAGE_UNIFIED_SCOPES.includes(x))&&(!s.includes('social:apply')||s.includes('social:draft'));
}
export function multimediaAuthorizationMetadata(){
  return {issuer:IMAGE_UNIFIED_ISSUER,authorization_endpoint:IMAGE_UNIFIED_ORIGIN+MULTIMEDIA_AUTH,
    token_endpoint:IMAGE_UNIFIED_ORIGIN+MULTIMEDIA_TOKEN,revocation_endpoint:IMAGE_UNIFIED_ORIGIN+MULTIMEDIA_REVOKE,
    scopes_supported:[...IMAGE_UNIFIED_SCOPES],response_types_supported:['code'],grant_types_supported:['authorization_code','refresh_token'],
    token_endpoint_auth_methods_supported:['client_secret_basic'],revocation_endpoint_auth_methods_supported:['client_secret_basic'],code_challenge_methods_supported:['S256']};
}
export type IssuerRoute=Readonly<{path:string;kind:'metadata'|'auth'|'asset'|'discovery'|'login'|'token'|'revoke'}>;
export function selectMultimediaIssuerRoute(method:string,url:string,callback:string):IssuerRoute|null{
  if(url.length>8192||!url.startsWith('/')||url.startsWith('//')||/[\\#\r\n]/.test(url))return null;
  let u:URL;try{u=new URL(url,IMAGE_UNIFIED_ORIGIN);}catch{return null;}
  if(u.origin!==IMAGE_UNIFIED_ORIGIN||u.pathname!==url.split('?')[0])return null;
  const p=u.pathname;
  if(method==='GET'&&p===MULTIMEDIA_AS_METADATA&&!u.search)return {path:p,kind:'metadata'};
  if(method==='GET'&&p===MULTIMEDIA_AUTH){
    if(checkAuthorizationEntry(u.searchParams,IMAGE_UNIFIED_RESOURCE,IMAGE_UNIFIED_CLIENT,callback)!==null||!validMultimediaScopes(u.searchParams.get('scope')))return null;
    return {path:p+u.search,kind:'auth'};
  }
  if(method==='GET'&&(p===realm+'/.well-known/openid-configuration'||p===oidc+'certs')&&!u.search)return {path:p,kind:'discovery'};
  if(method==='GET'&&/^\/resources\/[A-Za-z0-9_./-]+$/.test(p)&&p.split('/').every(s=>s!=='.'&&s!=='..'))return {path:p+u.search,kind:'asset'};
  if(method==='POST'&&p===realm+'/login-actions/authenticate')return {path:p+u.search,kind:'login'};
  if(method==='POST'&&p===MULTIMEDIA_TOKEN&&!u.search)return {path:p,kind:'token'};
  if(method==='POST'&&p===MULTIMEDIA_REVOKE&&!u.search)return {path:p,kind:'revoke'};
  return null;
}
export function validMultimediaOAuthForm(kind:'token'|'revoke',body:string,callback:string,authorization:string|undefined){
  if(!authorization||!/^Basic [A-Za-z0-9+/]+={0,2}$/i.test(authorization))return false;
  const p=new URLSearchParams(body),grant=p.get('grant_type');
  const keys=kind==='revoke'?['token','token_type_hint','client_id']:
    grant==='authorization_code'?['grant_type','code','code_verifier','redirect_uri','resource','client_id']:
    grant==='refresh_token'?['grant_type','refresh_token','resource','client_id','scope']:[];
  if(!keys.length||[...p.keys()].some(k=>!keys.includes(k)||p.getAll(k).length!==1))return false;
  if(p.has('client_id')&&p.get('client_id')!==IMAGE_UNIFIED_CLIENT)return false;
  try{
    const basic=Buffer.from(authorization.slice(6),'base64').toString('utf8'),i=basic.indexOf(':');
    if(i<1||decodeURIComponent(basic.slice(0,i).replace(/\+/g,' '))!==IMAGE_UNIFIED_CLIENT||!basic.slice(i+1))return false;
  }catch{return false;}
  if(kind==='revoke')return !!p.get('token')&&(!p.has('token_type_hint')||['access_token','refresh_token'].includes(p.get('token_type_hint')!));
  if(grant==='authorization_code')return p.get('resource')===IMAGE_UNIFIED_RESOURCE&&!!p.get('code')&&p.get('redirect_uri')===callback&&/^[A-Za-z0-9._~-]{43,128}$/.test(p.get('code_verifier')??'');
  return (!p.has('resource')||p.get('resource')===IMAGE_UNIFIED_RESOURCE)&&!!p.get('refresh_token')&&(!p.has('scope')||validMultimediaScopes(p.get('scope')));
}
export function stripMultimediaOwnerCookies(raw:string|undefined){
  if(!raw)return undefined;
  const safe=raw.split(';').map(x=>x.trim()).filter(x=>x&&!/^__Host-smm-(?:image-execution-|image-)?owner\s*=/i.test(x));
  return safe.length?safe.join('; '):undefined;
}
