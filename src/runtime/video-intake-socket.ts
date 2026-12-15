// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Offline one-shot socket rehearsal. The approved identity is injected by a
// trusted operator, never learned from the wire. No production listener.
import { createServer,type Socket } from 'node:net';
import { lstat,realpath,chmod } from 'node:fs/promises';
import { join,resolve } from 'node:path';
import { acceptVideoIntakeCandidate } from './video-intake-handler.ts';
import { decodeVideoWorkerMessage,VIDEO_WORKER_MESSAGE_MAX } from './video-worker-contract.ts';
import { type SignedVideoReceiveGrant } from './video-receive-delegation.ts';
import { encodeDelegatedVideoIntakeHeaderCandidate,encodeVideoIntakeHeaderCandidate,parseVideoIntakeHeaderCandidate } from './video-intake-frame.ts';
import { createConnection } from 'node:net';
import { once } from 'node:events';
type Approved=Readonly<{sha256:string;byteLength:number}>;
type Check=()=>Promise<void>;
function deny():never{throw Error('video intake socket unavailable');}
const NAME='video-intake.sock';
async function endpoint(root:string){
  const d=await lstat(root);
  if(resolve(root)!==root||await realpath(root)!==root||!d.isDirectory()||d.uid!==process.getuid?.()||(d.mode&0o7777)!==0o700)deny();
  const path=join(root,NAME);
  if(Buffer.byteLength(path)>100)deny();
  return path;
}
async function checkSocket(path:string){
  const s=await lstat(path);
  if(!s.isSocket()||s.uid!==process.getuid?.()||(s.mode&0o7777)!==0o600)deny();
}
const reply=Object.freeze({version:1,state:'queued',decoderVerified:false,publicationEnabled:false});
function parseReply(raw:unknown){
  if(JSON.stringify(raw)!==JSON.stringify(reply))deny();return reply;
}
// Use a read-only facade, so the intake handler destroying its input never
// implicitly closes the accepted socket before its response is written.
import { PassThrough } from 'node:stream';
export async function startVideoIntakeSocketCandidate(socketRoot:string,stateRoot:string,approved:Approved,
  authorize:Check,checkStorage:Check,limits={totalMs:120_000,idleMs:10_000}){
  if(!Number.isSafeInteger(limits.totalMs)||limits.totalMs<1||limits.totalMs>120_000||
     !Number.isSafeInteger(limits.idleMs)||limits.idleMs<1||limits.idleMs>10_000)deny();
  const path=await endpoint(socketRoot);
  const immutable=Object.freeze({sha256:approved.sha256,byteLength:approved.byteLength});
  parseVideoIntakeHeaderCandidate({version:1,operation:'receive',...immutable});
  let claimed=false,closing=false,task:Promise<void>|undefined;
  const sockets=new Set<Socket>();
  const server=createServer({allowHalfOpen:true},socket=>{
    socket.on('error',()=>{});
    if(closing||claimed){socket.destroy();return;}
    claimed=true;sockets.add(socket);
    const controller=new AbortController();
    const abort=()=>{controller.abort();socket.destroy();};
    const timer=setTimeout(abort,limits.totalMs);
    socket.setTimeout(limits.idleMs,abort);
    socket.once('close',()=>{controller.abort();sockets.delete(socket);});
    // A separate readable facade preserves the half-open write side after EOF.
    const input=new PassThrough({highWaterMark:64*1024});
    // A socket async iterator destroys the duplex on read EOF even with
    // allowHalfOpen. Pipe preserves the response side and backpressure.
    input.on('error',()=>{});
    socket.pipe(input);
    socket.once('error',()=>input.destroy());
    // Cancellation must also wake an iterator waiting for a stalled peer.
    controller.signal.addEventListener('abort',()=>input.destroy(),{once:true});
    task=(async()=>{
      try{
        await acceptVideoIntakeCandidate(stateRoot,input,immutable,authorize,checkStorage,controller.signal);
        if(controller.signal.aborted||socket.destroyed)deny();
        await new Promise<void>((ok,fail)=>{
          socket.once('close',()=>fail(Error('closed')));
          socket.end(JSON.stringify(reply),ok);
        });
      }catch{socket.destroy();}
      finally{clearTimeout(timer);socket.setTimeout(0);socket.unpipe(input);input.destroy();}
    })();
  });
  await new Promise<void>((ok,fail)=>{server.once('error',fail);server.listen(path,()=>{server.off('error',fail);ok();});});
  server.on('error',()=>{closing=true;for(const s of sockets)s.destroy();});
  try{await chmod(path,0o600);await checkSocket(path);}
  catch{await new Promise<void>(ok=>server.close(()=>ok()));deny();}
  return Object.freeze({async close(){
    closing=true;for(const s of sockets)s.destroy();
    await new Promise<void>(ok=>server.close(()=>ok()));await task;
  }});
}
export async function sendVideoIntakeSocketCandidate(socketRoot:string,approved:Approved,body:AsyncIterable<Uint8Array>,signal?:AbortSignal){
  return sendToVideoSocketCandidate(await endpoint(socketRoot),approved,body,signal);
}
// Fixed installed endpoint; no caller-selected path or destination.
export async function sendInstalledVideoIntakeCandidate(approved:Approved,body:AsyncIterable<Uint8Array>,signal?:AbortSignal){
  const root=await lstat('/run');
  if(await realpath('/run')!=='/run'||!root.isDirectory()||root.uid!==0||(root.mode&0o022)!==0||!process.getuid?.()||process.getuid()===65534)deny();
  return sendToVideoSocketCandidate('/run/smm-video-intake.sock',approved,body,signal);
}
export async function sendDelegatedVideoIntakeSocketCandidate(socketRoot:string,grant:SignedVideoReceiveGrant,body:AsyncIterable<Uint8Array>,signal?:AbortSignal){
  return sendToVideoSocketCandidate(await endpoint(socketRoot),grant.approval,body,signal,grant);
}
export async function sendInstalledDelegatedVideoIntakeCandidate(grant:SignedVideoReceiveGrant,body:AsyncIterable<Uint8Array>,signal?:AbortSignal){
  const root=await lstat('/run');
  if(await realpath('/run')!=='/run'||!root.isDirectory()||root.uid!==0||(root.mode&0o022)!==0||!process.getuid?.()||process.getuid()===65534)deny();
  return sendToVideoSocketCandidate('/run/smm-video-delegated-intake.sock',grant.approval,body,signal,grant);
}
async function sendToVideoSocketCandidate(path:string,approved:Approved,body:AsyncIterable<Uint8Array>,signal?:AbortSignal,grant?:SignedVideoReceiveGrant){
  const header=parseVideoIntakeHeaderCandidate({version:1,operation:'receive',sha256:approved.sha256,byteLength:approved.byteLength});
  const encoded=grant?encodeDelegatedVideoIntakeHeaderCandidate(grant,Date.now()):encodeVideoIntakeHeaderCandidate(header);
  await checkSocket(path);
  if(signal?.aborted)deny();
  const socket=createConnection({path,allowHalfOpen:true});
  socket.on('error',()=>{});
  const controller=new AbortController();
  let phase='connect',reason='unspecified',n=0;
  const started=performance.now();
  const abort=()=>{controller.abort();socket.destroy();};
  const externalAbort=()=>{reason='outer-abort';abort();};
  const timer=setTimeout(()=>{reason='total-deadline';abort();},120_000);
  socket.setTimeout(10_000,()=>{reason='socket-idle';abort();});
  signal?.addEventListener('abort',externalAbort,{once:true});
  if(signal?.aborted)externalAbort();
  try{
    await once(socket,'connect',{signal:controller.signal});
    const response=(async()=>{
      const chunks:Buffer[]=[];let n=0;
      for await(const b of socket){n+=b.length;if(n>VIDEO_WORKER_MESSAGE_MAX)deny();chunks.push(Buffer.from(b));}
      return parseReply(decodeVideoWorkerMessage(Buffer.concat(chunks,n)));
    })();
    // Observe rejection immediately even while the sender is backpressured.
    response.catch(()=>{if(reason==='unspecified')reason='invalid-or-closed-receipt';socket.destroy();});
    async function write(b:Uint8Array){
      if(controller.signal.aborted||socket.destroyed)deny();
      await new Promise<void>((ok,fail)=>socket.write(b,e=>e?fail(e):ok()));
    }
    phase='header';
    await write(encoded);
    phase='body';
    for await(const b of body){
      if(!(b instanceof Uint8Array)||b.byteLength>header.byteLength-n)deny();
      for(let off=0;off<b.length;off+=64*1024)await write(b.subarray(off,off+64*1024));
      n+=b.byteLength;
    }
    if(controller.signal.aborted||n!==header.byteLength)deny();
    phase='receipt';
    socket.end();
    return await response;
  }catch{
    console.error('VIDEO_SOCKET_FAILURE phase='+phase+' reason='+reason+' bodyBytes='+n+' elapsedMs='+Math.round(performance.now()-started));
    deny();
  }finally{clearTimeout(timer);signal?.removeEventListener('abort',externalAbort);socket.destroy();}
}
