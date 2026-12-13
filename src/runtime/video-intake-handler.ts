// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Offline broker intake handler. The caller must enforce the dedicated UID,
// external flock, socket peer boundary and a bounded stream lifetime.
import { type Readable } from 'node:stream';
import { readVideoIntakeFrameCandidate,type VideoIntakeHeader } from './video-intake-frame.ts';
import { receiveVideoIntakeCandidate } from './video-private-intake.ts';
import { inspectLockedVideoStorageCandidate,inspectInstalledVideoStorageCandidate } from './video-installed-storage.ts';
import { type VideoWorkerRequest } from './video-worker-contract.ts';
type Approved=Readonly<{sha256:string;byteLength:number}>;
type Check=()=>Promise<void>;
function deny():never{throw Error('video intake unavailable or recovery required');}
export async function acceptVideoIntakeCandidate(root:string,input:Readable,approved:Approved,
  authorize:Check,checkStorage:Check,signal?:AbortSignal){
  let frame:Awaited<ReturnType<typeof readVideoIntakeFrameCandidate>>|undefined;
  const check=async()=>{
    if(signal?.aborted)deny();
    try{await authorize();}catch{console.error('VIDEO_INTAKE_CHECK_FAILED authority');deny();}
    try{await checkStorage();}catch{console.error('VIDEO_INTAKE_CHECK_FAILED storage');deny();}
    if(signal?.aborted)deny();
  };
  try{
    await check();
    frame=await readVideoIntakeFrameCandidate(input);
    const h:VideoIntakeHeader=frame.header;
    if(h.sha256!==approved.sha256||h.byteLength!==approved.byteLength)deny();
    const result=await receiveVideoIntakeCandidate(root,{status:200,headers:{
      'content-type':'video/mp4','content-length':String(h.byteLength)
    },body:frame.body},approved,check,signal);
    // Internal request only. Never return this object directly as an MCP reply.
    const request:VideoWorkerRequest=result.request;
    return Object.freeze({request,decoderVerified:false as const,publicationEnabled:false as const});
  }catch{deny();}finally{frame?.close();input.destroy();}
}
// Not registered as a service. A trusted launcher must hold the real flock,
// and supply an independently authorized, immutable size/digest and authority.
export async function acceptInstalledVideoIntakeCandidate(input:Readable,approved:Approved,
  authorize:Check,signal?:AbortSignal){
  const initial=await inspectLockedVideoStorageCandidate();
  const check=async()=>{
    const current=await inspectInstalledVideoStorageCandidate();
    if(JSON.stringify(current)!==JSON.stringify(initial))deny();
  };
  return acceptVideoIntakeCandidate('/var/lib/smm-video-broker',input,approved,authorize,check,signal);
}
