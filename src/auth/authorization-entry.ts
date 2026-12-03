// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Narrow pre-registered authorization GET policy. No token issuing or rewriting.
export function checkAuthorizationEntry(params:URLSearchParams,resource:string,clientId:string,exactCallback?:string):'invalid_target'|'invalid_request'|null{
  const resources=params.getAll('resource');
  if(resources.length!==1||resources[0]!==resource)return 'invalid_target';
  const allowed=new Set(['client_id','response_type','redirect_uri','scope','state','code_challenge','code_challenge_method','resource','response_mode','ui_locales']);
  const seen=new Set<string>();
  for(const [key] of params){
    if(!allowed.has(key)||seen.has(key))return 'invalid_request';
    seen.add(key);
  }
  // Optional OIDC display-language hint only; never used for identity or authorization.
  const locales=params.get('ui_locales');
  if(locales!==null&&(locales.length>256||!/^[A-Za-z]{1,8}(?:-[A-Za-z0-9]{1,8})*(?: [A-Za-z]{1,8}(?:-[A-Za-z0-9]{1,8})*)*$/.test(locales)))return 'invalid_request';
  if(params.get('client_id')!==clientId||params.get('response_type')!=='code'||
     params.get('code_challenge_method')!=='S256'||
     !/^[A-Za-z0-9_-]{43}$/.test(params.get('code_challenge')??'')||
     !params.get('state')||!params.get('redirect_uri')||
     (exactCallback!==undefined&&params.get('redirect_uri')!==exactCallback)||
     (params.has('response_mode')&&params.get('response_mode')!=='query'))return 'invalid_request';
  return null;
}
