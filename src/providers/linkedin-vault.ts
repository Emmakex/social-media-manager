// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Owner-local sealed credential package. No remote writes or account publication.
import { createCipheriv,createDecipheriv,randomBytes } from 'node:crypto';
import { mkdir,lstat,realpath,open } from 'node:fs/promises';
import { constants } from 'node:fs';
import { dirname,join,resolve } from 'node:path';
import type { Credentials,VerifiedMember } from './linkedin-identity.ts';
const aad=Buffer.from('smm:linkedin:personal:owner:v1');
export function sealCredential(value:unknown,key:Buffer){
  if(key.length!==32)throw Error('invalid vault key');
  const iv=randomBytes(12);const cipher=createCipheriv('aes-256-gcm',key,iv);
  cipher.setAAD(aad);
  const ciphertext=Buffer.concat([cipher.update(JSON.stringify(value),'utf8'),cipher.final()]);
  return {version:1,iv:iv.toString('base64'),tag:cipher.getAuthTag().toString('base64'),ciphertext:ciphertext.toString('base64')};
}
export function unsealCredential(value:ReturnType<typeof sealCredential>,key:Buffer):unknown{
  if(value.version!==1||key.length!==32)throw Error('invalid vault');
  const iv=Buffer.from(value.iv,'base64'),tag=Buffer.from(value.tag,'base64');
  if(iv.length!==12||tag.length!==16)throw Error('invalid vault');
  const d=createDecipheriv('aes-256-gcm',key,iv,{authTagLength:16});d.setAAD(aad);d.setAuthTag(tag);
  return JSON.parse(Buffer.concat([d.update(Buffer.from(value.ciphertext,'base64')),d.final()]).toString('utf8'));
}
async function exclusive(path:string,contents:Buffer|string){
  const f=await open(path,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600);
  try{await f.writeFile(contents);await f.sync();}finally{await f.close();}
}
export async function saveOwnerEnrollment(dir:string,credentials:Credentials,member:VerifiedMember){
  const parent=dirname(dir);const p=await lstat(parent);
  if(!p.isDirectory()||p.uid!==process.getuid?.()||await realpath(parent)!==resolve(parent)||(p.mode&0o022)!==0)throw Error('unsafe owner directory');
  const key=randomBytes(32);
  try{
    const sealed=sealCredential({provider:'linkedin',kind:'personal',actorId:'smm-owner',workspaceId:'smm-owner-workspace',credentials,
      subject:member.subject,scopes:member.scopes,expiresAt:member.expiresAt,publicationEnabled:false},key);
    await mkdir(dir,{mode:0o700}); // no existing account replacement, including symlinks
    await exclusive(join(dir,'vault.key'),key);
    await exclusive(join(dir,'account.enc.json'),JSON.stringify(sealed)+'\n');
  }finally{key.fill(0);}
}
