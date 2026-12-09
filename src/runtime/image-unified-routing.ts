// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Proposed dedicated host. This constant does not provision DNS, TLS or OAuth.
export const IMAGE_UNIFIED_ORIGIN='https://multimedia.kairoseth.com';
export const IMAGE_UNIFIED_RESOURCE=IMAGE_UNIFIED_ORIGIN+'/mcp';
export const IMAGE_UNIFIED_HOST=new URL(IMAGE_UNIFIED_ORIGIN).host;
export const IMAGE_UNIFIED_METADATA='/.well-known/oauth-protected-resource/mcp';
const getOwner=new Set(['/owner/image/review','/owner/image/execution-review']);
const postOwner=new Set(['/owner/image/login','/owner/image/approve','/owner/image/execution-login','/owner/image/authorize-execution']);
export function selectUnifiedImageRoute(method:string,url:string){
  if(url.length>2048||!url.startsWith('/')||url.startsWith('//')||/[\\#\r\n]/.test(url))return null;
  let u:URL;try{u=new URL(url,IMAGE_UNIFIED_ORIGIN);}catch{return null;}
  if(u.origin!==IMAGE_UNIFIED_ORIGIN||u.pathname!==url.split('?')[0])return null;
  if(u.pathname==='/mcp'&&!u.search)return 'mcp' as const;
  if(method==='GET'&&u.pathname===IMAGE_UNIFIED_METADATA&&!u.search)return 'metadata' as const;
  if(method==='GET'&&getOwner.has(u.pathname)&&u.search)return 'owner' as const;
  if(method==='POST'&&postOwner.has(u.pathname)&&!u.search)return 'owner' as const;
  return null;
}
export function imageOwnerLinks(draftId:string,planId:string){
  const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
  if(!uuid.test(draftId)||!uuid.test(planId))throw Error('invalid image owner link');
  const q='?'+new URLSearchParams({draftId,planId});
  return Object.freeze({reviewUrl:IMAGE_UNIFIED_ORIGIN+'/owner/image/review'+q,
    executionReviewUrl:IMAGE_UNIFIED_ORIGIN+'/owner/image/execution-review'+q});
}
