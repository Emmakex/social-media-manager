// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Same-UID private Unix transport candidate. No public registration, native
// decoder import, or cross-UID authorization. The future broker owns claims.
import { createServer,createConnection,type Socket } from 'node:net';
import { lstat,realpath,chmod } from 'node:fs/promises';
import { join,resolve } from 'node:path';
import { decodeVideoWorkerMessage,encodeVideoWorkerMessage,parseVideoWorkerRequest,parseVideoWorkerReceipt,
  VIDEO_WORKER_MESSAGE_MAX,VIDEO_WORKER_JOB_MS,type VideoWorkerRequest } from './video-worker-contract.ts';

const NAME='video-worker.sock',FRAME_MS=5000;
function deny():never{throw Error('video worker transport rejected or unavailable');}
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
function readFrame(socket:Socket,ms:number):Promise<unknown>{
  return new Promise((ok,fail)=>{
    let size=0;const chunks:Buffer[]=[];
    const timer=setTimeout(()=>{socket.destroy();finish(false);},ms);
    const cleanup=()=>{
      clearTimeout(timer);
      socket.off('data',data);socket.off('end',end);socket.off('error',error);socket.off('close',error);
    };
    let done=false;
    function finish(success:boolean){
      if(done)return;done=true;cleanup();
      if(!success){fail(Error('video worker transport rejected or unavailable'));return;}
      try{ok(decodeVideoWorkerMessage(Buffer.concat(chunks,size)));}catch{fail(Error('video worker transport rejected or unavailable'));}
    }
    function data(b:Buffer){
      size+=b.length;if(size>VIDEO_WORKER_MESSAGE_MAX){socket.destroy();finish(false);return;}
      chunks.push(Buffer.from(b));
    }
    function end(){finish(true);}
    function error(){finish(false);}
    socket.on('data',data);socket.once('end',end);socket.once('error',error);socket.once('close',error);
  });
}
type Handler=(request:VideoWorkerRequest,signal:AbortSignal)=>Promise<unknown>;
// The handler must be supplied by a trusted local broker. This does not start
// FFmpeg or prove worker termination. Retain the busy flag until handler settles.
export async function startVideoWorkerSocketCandidate(root:string,handle:Handler,now=Date.now){
  const path=await endpoint(root);
  let busy=false,closing=false,task:Promise<void>|undefined;
  const sockets=new Set<Socket>();
  const server=createServer({allowHalfOpen:true},socket=>{
    socket.on('error',()=>{});
    if(closing||busy){socket.destroy();return;}
    busy=true;sockets.add(socket);
    const controller=new AbortController();
    socket.once('close',()=>{controller.abort();sockets.delete(socket);});
    task=(async()=>{
      let timer:ReturnType<typeof setTimeout>|undefined;
      try{
        const q=parseVideoWorkerRequest(await readFrame(socket,FRAME_MS),now());
        if(socket.destroyed)deny();
        timer=setTimeout(()=>{controller.abort();socket.destroy();},Math.min(VIDEO_WORKER_JOB_MS,q.expiresAt-now()));
        const raw=await handle(q,controller.signal);
        if(controller.signal.aborted||socket.destroyed)deny();
        const receipt=parseVideoWorkerReceipt(raw,q,now());
        await new Promise<void>((ok,fail)=>{
          socket.once('close',()=>fail(Error('closed')));
          socket.end(encodeVideoWorkerMessage(receipt),ok);
        });
      }catch{socket.destroy();}
      finally{if(timer!==undefined)clearTimeout(timer);busy=false;}
    })();
  });
  // Never unlink an existing endpoint or take over a stale listener automatically.
  await new Promise<void>((ok,fail)=>{
    server.once('error',fail);server.listen(path,()=>{server.off('error',fail);ok();});
  });
  server.on('error',()=>{closing=true;for(const s of sockets)s.destroy();});
  try{await chmod(path,0o600);await checkSocket(path);}
  catch{await new Promise<void>(ok=>server.close(()=>ok()));deny();}
  return Object.freeze({
    async close(){
      closing=true;for(const s of sockets)s.destroy();
      await new Promise<void>(ok=>server.close(()=>ok()));
      await task;
    }
  });
}
export async function requestVideoWorkerCandidate(root:string,request:VideoWorkerRequest,now=Date.now){
  const q=parseVideoWorkerRequest(request,now()),path=await endpoint(root);
  return requestAt(path,q,now);
}
// Dedicated broker account only; systemd owns the fixed endpoint under /run.
// This helper never starts a unit via sudo or accepts a caller-selected path.
export async function requestSystemdVideoDecoderCandidate(request:VideoWorkerRequest,now=Date.now){
  const q=parseVideoWorkerRequest(request,now());
  const parent=await lstat('/run');
  if(await realpath('/run')!=='/run'||!parent.isDirectory()||parent.uid!==0||(parent.mode&0o022)!==0)deny();
  return requestAt('/run/smm-video-decoder.sock',q,now);
}
async function requestAt(path:string,q:VideoWorkerRequest,now:()=>number){
  await checkSocket(path);
  const socket=createConnection({path,allowHalfOpen:true});
  socket.on('error',()=>{});
  try{
    // One canonical request per connection. EOF delimits the frame; no paths
    // or claim tokens are carried. Worker response is checked against the job.
    const ms=Math.min(VIDEO_WORKER_JOB_MS,q.expiresAt-now());
    if(ms<=0)deny();
    const reply=readFrame(socket,ms);
    socket.end(encodeVideoWorkerMessage(q));
    return parseVideoWorkerReceipt(await reply,q,now());
  }catch{deny();}
  finally{socket.destroy();}
}
