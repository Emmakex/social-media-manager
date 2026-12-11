// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Candidate: a distinct media-only resource mode. Never grants publication.
export const MEDIA_SCOPE='social:media:ingest';
export const MEDIA_TOOL='social_ingest_image';
export const MEDIA_SCOPES=Object.freeze(['social:read',MEDIA_SCOPE]);
export function validMediaScopes(scopes:readonly string[]):boolean{
  return scopes.includes('social:read')&&new Set(scopes).size===scopes.length&&scopes.every(s=>MEDIA_SCOPES.includes(s));
}
export function validMediaScopeString(scope:string|null):boolean{
  return typeof scope==='string'&&validMediaScopes(scope.split(' '));
}
export function allowedMediaTool(tool:string|undefined):boolean{
  return tool===undefined||tool==='social_get_status'||tool===MEDIA_TOOL;
}
