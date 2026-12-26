// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Exact image destinations. Compiled names are a ceiling, not runtime authority.
export const IMAGE_EU_BLOB_HOST='oaisdmntprnortheu.blob.core.windows.net';
export const IMAGE_UK_BLOB_HOST='oaisdmntprukwest.blob.core.windows.net';
export const IMAGE_EU_CONTENT_HOST='sdmntprnortheu.oaiusercontent.com';
export const IMAGE_V3_HOSTS=Object.freeze([IMAGE_EU_BLOB_HOST,IMAGE_UK_BLOB_HOST,IMAGE_EU_CONTENT_HOST]);
export function isExactImageV3Hosts(hosts:unknown):boolean{
  return Array.isArray(hosts)&&hosts.length===IMAGE_V3_HOSTS.length&&IMAGE_V3_HOSTS.every((host,i)=>hosts[i]===host);
}
