// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Internal owner-local vault reader. Never expose decrypted data to MCP.
import { open,lstat,realpath } from 'node:fs/promises';
import { constants } from 'node:fs';
import { join,resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { unsealCredential } from './linkedin-vault.ts';
import { parseCredentials,linkedInScopes,verifyLinkedInMember,type Credentials } from './linkedin-identity.ts';
type Enrollment=Readonly<{credentials:Credentials;subject:string;expiresAt:number;accountId:string}>;
const record=(x:unknown):x is Record<string,unknown>=>!!x&&typeof x==='object'&&!Array.isArray(x);
async function readPrivate(path:string,limit:number){
  const f=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
  try{
    const s=await f.stat();if(!s.isFile()||s.uid!==process.getuid?.()||(s.mode&0o777)!==0o600||s.size>limit)throw Error('unsafe vault file');
    const buf=Buffer.alloc(limit+1);let n=0;
    while(n<buf.length){const r=await f.read(buf,n,buf.length-n,n);if(!r.bytesRead)break;n+=r.bytesRead;}
    if(n>limit||n!==s.size)throw Error('invalid vault length');
    return buf.subarray(0,n);
  }finally{await f.close();}
}
export async function readOwnerEnrollment(dir:string,now=Date.now):Promise<Enrollment>{
  const s=await lstat(dir);
  if(!s.isDirectory()||s.uid!==process.getuid?.()||(s.mode&0o777)!==0o700||await realpath(dir)!==resolve(dir))throw Error('unsafe vault directory');
  const key=await readPrivate(join(dir,'vault.key'),32);
  try{
    const envelope:unknown=JSON.parse((await readPrivate(join(dir,'account.enc.json'),32768)).toString('utf8'));
    if(!record(envelope)||Object.keys(envelope).length!==4||envelope.version!==1||
      typeof envelope.iv!=='string'||typeof envelope.tag!=='string'||typeof envelope.ciphertext!=='string')throw Error('invalid vault envelope');
    const x=unsealCredential({version:1,iv:envelope.iv,tag:envelope.tag,ciphertext:envelope.ciphertext},key);
    if(!record(x)||Object.keys(x).length!==9||x.provider!=='linkedin'||x.kind!=='personal'||x.actorId!=='smm-owner'||
      x.workspaceId!=='smm-owner-workspace'||x.publicationEnabled!==false||
      typeof x.subject!=='string'||!/^[A-Za-z0-9_-]{1,256}$/.test(x.subject)||
      typeof x.expiresAt!=='number'||!Number.isSafeInteger(x.expiresAt)||x.expiresAt<=Math.floor(now()/1000)+60||
      !Array.isArray(x.scopes)||x.scopes.length!==linkedInScopes.length||linkedInScopes.some((v,i)=>x.scopes instanceof Array&&x.scopes[i]!==v))
      throw Error('invalid or expired owner enrollment');
    const credentials=parseCredentials(x.credentials);
    const accountId='linkedin-personal:'+createHash('sha256').update(JSON.stringify([credentials.clientId,x.subject])).digest('hex');
    return Object.freeze({credentials,subject:x.subject,expiresAt:x.expiresAt,accountId});
  }finally{key.fill(0);}
}
export async function reverifyOwnerEnrollment(dir:string,send:typeof fetch=fetch,now=Date.now){
  const e=await readOwnerEnrollment(dir,now);
  const m=await verifyLinkedInMember(e.credentials,send,now);
  if(m.subject!==e.subject||m.expiresAt!==e.expiresAt)throw Error('owner binding changed');
  return e;
}
