// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Private local staging configuration; no environment-derived identity or public listener.
import { open } from 'node:fs/promises';
import { constants } from 'node:fs';

export type StagingConfig=Readonly<{
  resource:string;issuer:string;endpoint:string;clientId:string;clientSecret:string;
  subject:string;actorId:string;workspaceId:string;mongoUri:string;database:string;port:number;
}>;
const keys=['resource','issuer','endpoint','clientId','clientSecret','subject','actorId','workspaceId','mongoUri','database','port'] as const;
export function parseStagingConfig(value:unknown):StagingConfig{
  if(!value||typeof value!=='object'||Array.isArray(value))throw Error('invalid configuration');
  const o=value as Record<string,unknown>;
  if(Object.keys(o).length!==keys.length||keys.some(k=>!Object.hasOwn(o,k)))throw Error('invalid configuration keys');
  for(const k of keys){
    if(k==='port')continue;
    if(typeof o[k]!=='string'||!(o[k] as string).trim()||(o[k] as string).length>4096)throw Error('invalid configuration value');
  }
  if(typeof o.port!=='number'||!Number.isInteger(o.port)||o.port<1024||o.port>65535)throw Error('invalid port');
  const c=o as StagingConfig;
  for(const s of [c.resource,c.issuer,c.endpoint]){
    const u=new URL(s);
    if(u.protocol!=='https:'||u.username||u.password||u.search||u.hash||u.href!==s)throw Error('invalid HTTPS URL');
  }
  if(new URL(c.resource).pathname!=='/mcp'||c.clientId!==c.resource||
     !c.endpoint.startsWith(c.issuer.replace(/\/$/,'')+'/'))throw Error('invalid resource configuration');
  const uri=/^mongodb:\/\/[A-Za-z0-9._~%!-]+:[A-Za-z0-9._~%!-]+@127\.0\.0\.1:([0-9]{1,5})\/([a-z0-9_]+)$/.exec(c.mongoUri);
  if(!uri||Number(uri[1])<1||Number(uri[1])>65535||uri[2]!==c.database||
     !/^smm_staging_[a-z0-9_]{1,40}$/.test(c.database))throw Error('dedicated loopback MongoDB required');
  for(const id of [c.subject,c.actorId,c.workspaceId])if(id.length>256||id!==id.trim())throw Error('invalid binding');
  return Object.freeze({...c});
}
export async function readStagingConfig(path:string){
  const file=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
  try{
    const stat=await file.stat();
    if(!stat.isFile()||stat.size>16384||(stat.mode&0o077)!==0||stat.uid!==process.getuid?.())throw Error('unsafe configuration file');
    const buf=Buffer.alloc(16385);
    const {bytesRead}=await file.read(buf,0,buf.length,0);
    if(bytesRead>16384)throw Error('configuration too large');
    return parseStagingConfig(JSON.parse(buf.subarray(0,bytesRead).toString('utf8')));
  }finally{await file.close();}
}
