// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Media-only runtime: fixed private paths, operator gate and exclusive maintenance.
import { constants as C } from 'node:fs';
import { open,lstat,realpath } from 'node:fs/promises';
import { join,resolve } from 'node:path';
import { createMediaPipeline } from '../service/media-pipeline.ts';
import { createSocketImageRunner } from '../service/socket-image-runner.ts';
import type { MediaDependencies,MediaPolicy } from '../service/media-ingestion.ts';
import { ROUTINE_REQUEST_MS } from './routine-media-policy.ts';
export const MEDIA_SOCKET='/run/smm-media-staging/normalize.sock';
export const MEDIA_GATE='media-ingestion.json';
export const MEDIA_ROOT='media-assets';
export const SWEEP_MS=5*60*1000;
const MAX_GATE_MS=30*60*1000;
const hostPattern=/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
export function parseMediaGate(value:unknown,now=Date.now()):MediaPolicy{
  if(!value||typeof value!=='object'||Array.isArray(value)||Object.getPrototypeOf(value)!==Object.prototype)throw Error('invalid media gate');
  const o=value as Record<string,unknown>,keys=['mode','enabled','epoch','host','expiresAt','publicationEnabled'];
  if(Reflect.ownKeys(o).length!==keys.length||keys.some(k=>!Object.hasOwn(o,k)||!('value' in Object.getOwnPropertyDescriptor(o,k)!))||o.mode!=='media-ingestion'||o.enabled!==true||o.publicationEnabled!==false||typeof o.epoch!=='string'||!/^[a-f0-9]{64}$/.test(o.epoch)||typeof o.host!=='string'||!hostPattern.test(o.host)||typeof o.expiresAt!=='number'||!Number.isSafeInteger(o.expiresAt)||!Number.isSafeInteger(now)||now<1||o.expiresAt<=now||o.expiresAt-now>MAX_GATE_MS)throw Error('invalid or expired media gate');
  return Object.freeze({enabled:true,epoch:o.epoch,host:o.host,expiresAt:o.expiresAt});
}
async function checkPrivateDir(dir:string){
  const s=await lstat(dir);
  if(!s.isDirectory()||s.uid!==process.getuid?.()||(s.mode&0o7777)!==0o700||resolve(dir)!==dir||await realpath(dir)!==dir)throw Error('unsafe media configuration directory');
}
export async function readMediaGate(dir:string,now=Date.now()){
  await checkPrivateDir(dir);
  const f=await open(join(dir,MEDIA_GATE),C.O_RDONLY|C.O_NOFOLLOW|C.O_NONBLOCK);
  try{
    const s=await f.stat();if(!s.isFile()||s.uid!==process.getuid?.()||(s.mode&0o7777)!==0o600||s.nlink!==1||s.size<1||s.size>4096)throw Error('unsafe media gate');
    const bytes=Buffer.alloc(s.size+1);let n=0;
    while(n<bytes.length){const r=await f.read(bytes,n,bytes.length-n,n);if(!r.bytesRead)break;n+=r.bytesRead;}
    if(n!==s.size)throw Error('media gate size changed');
    // Reject duplicate/noncanonical fields using exact canonical JSON (optional final newline).
    const raw=new TextDecoder('utf-8',{fatal:true}).decode(bytes.subarray(0,n));
    const data:unknown=JSON.parse(raw);
    const policy=parseMediaGate(data,now);
    const canonical=JSON.stringify(data);
    if(raw!==canonical&&raw!==canonical+'\n')throw Error('noncanonical media gate');
    return policy;
  }finally{await f.close();}
}
export async function assertMediaSocket(){
  const dir='/run/smm-media-staging';
  const parent=await lstat(dir),socket=await lstat(MEDIA_SOCKET);
  if(!parent.isDirectory()||parent.uid!==0||(parent.mode&0o022)!==0||await realpath(dir)!==dir||!socket.isSocket()||socket.uid!==process.getuid?.()||(socket.mode&0o7777)!==0o600)throw Error('unsafe media socket');
}
// Internal test seam: real runtime always supplies the reviewed retriever and fixed socket.
type Inputs=Pick<MediaDependencies,'retrieve'|'normalize'|'now'>&{checkReady?:()=>Promise<void>;routinePolicy?:(deadline:number)=>Promise<MediaPolicy>};
export async function createMediaRuntime(dir:string,inputs:Inputs){
  await checkPrivateDir(dir);
  const now=inputs.now??Date.now;
  let closed=false, faulted=false, active:Promise<unknown>|undefined;
  let requestDeadline=0;
  const pipeline=await createMediaPipeline({root:join(dir,MEDIA_ROOT),retrieve:inputs.retrieve,normalize:inputs.normalize,now,readPolicy:async()=>{
    if(closed||faulted){console.error('MEDIA_RUNTIME_NOT_READY');throw Error('media runtime unavailable');}
    let gate:MediaPolicy;
    try{gate=inputs.routinePolicy?await inputs.routinePolicy(requestDeadline):await readMediaGate(dir,now());}catch{console.error('MEDIA_GATE_REJECTED');throw Error('media gate unavailable');}
    try{await inputs.checkReady?.();}catch{console.error('MEDIA_SOCKET_REJECTED');throw Error('media socket unavailable');}
    return gate;
  }});
  // Startup requires an intact store even when the receive gate is absent.
  await pipeline.sweep();
  async function exclusive<T>(fn:()=>Promise<T>):Promise<T>{
    if(closed||active)throw Error('media runtime unavailable');
    const task=Promise.resolve().then(fn);active=task;
    try{return await task;}finally{if(active===task)active=undefined;}
  }
  async function maintain(){
    if(closed||active)return;
    try{await exclusive(()=>pipeline.sweep());faulted=false;}catch{faulted=true;console.error('MEDIA_MAINTENANCE_FAILED');}
  }
  const timer=setInterval(()=>{void maintain();},SWEEP_MS);timer.unref();
  return Object.freeze({
    ingest:(input:unknown,authorize:MediaDependencies['authorize'])=>exclusive(async()=>{
      if(faulted)throw Error('media runtime unavailable');
      requestDeadline=now()+ROUTINE_REQUEST_MS;
      try{return await pipeline.ingest(input,authorize);}finally{requestDeadline=0;}
    }),
    // Internal only; no MCP registration.
    maintain,
    close:async()=>{closed=true;clearInterval(timer);await active?.catch(()=>{});}
  });
}
export async function createGatewayMediaRuntime(dir:string,retrieve:MediaDependencies['retrieve'],routinePolicy?:Inputs['routinePolicy']){
  const run=createSocketImageRunner(MEDIA_SOCKET);
  // Discovery/status remain available while the receive gate or socket is absent.
  // No remote download until the private gate AND socket pass the readiness check.
  return createMediaRuntime(dir,{retrieve,routinePolicy,checkReady:assertMediaSocket,normalize:async bytes=>{await assertMediaSocket();return run(bytes);}});
}
