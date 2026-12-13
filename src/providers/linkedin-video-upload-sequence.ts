// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// One-shot upload sequence, unmounted. Injected exchange and checkpoint are synthetic
// test seams, not live authorization or durable persistence by themselves.
import { createHash } from 'node:crypto';
import { inspectValidatedVideoRangesCandidate,verifyValidatedVideoSourceCandidate } from '../runtime/video-validated-ranges.ts';
import { prepareVideoInitializeCandidate,parseVideoInitialization,prepareVideoFinalizeCandidate,
  classifyVideoAvailability,VIDEO_VERSION,type PartObservation } from './linkedin-rest-video-contract.ts';
type Plan=Readonly<{owner:string;sha256:string;byteLength:number;expiresAt:number}>;
type Request=Readonly<{url:string;method:'POST'|'PUT'|'GET';headers:Readonly<Record<string,string>>;body:string|Buffer|null}>;
type Reply=Readonly<{status:number;redirected:boolean;body:unknown;etag?:unknown}>;
type Stage='initialize-started'|'initialized'|'part-started'|'part-accepted'|'finalize-started'|'finalized'|'availability-started'|'available'|'pending'|'stopped';
type Checkpoint=Readonly<{stage:Stage;planHash:string;index?:number;partHash?:string;video?:string;etag?:string}>;
const hash=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
function deny():never{throw Error('video upload sequence stopped');}
type Part=Readonly<{index:number;firstByte:number;lastByte:number;sha256:string;bytes:Buffer}>;
type Source=Readonly<{
  verify:(plan:Plan,now:()=>number,signal?:AbortSignal)=>Promise<unknown>;
  ranges:(plan:Plan,initialization:unknown,consume:(part:Part)=>Promise<void>,now:()=>number,signal?:AbortSignal)=>Promise<unknown>;
}>;
type Dependencies={
  exchange:(request:Request)=>Promise<Reply>;
  checkpoint:(entry:Checkpoint)=>Promise<void>;
  authorize:()=>Promise<void>;
  now?:()=>number;signal?:AbortSignal
};
export function createVideoUploadSequenceCandidate(root:string,raw:Plan,approvedHash:string,deps:Dependencies){
  return createVideoUploadSequenceFromSourceCandidate({
    verify:(p,now,signal)=>verifyValidatedVideoSourceCandidate(root,p,now,signal),
    ranges:(p,init,consume,now,signal)=>inspectValidatedVideoRangesCandidate(root,p,init,consume,now,signal)
  },raw,approvedHash,deps);
}
function createVideoUploadSequenceFromSourceCandidate(source:Source,raw:Plan,approvedHash:string,deps:Dependencies){
  const plan=Object.freeze({...raw}),now=deps.now??Date.now;
  const planHash=hash(['video-upload-only-v1',plan.owner,plan.sha256,plan.byteLength,plan.expiresAt,VIDEO_VERSION]);
  const check=()=>{
    if(deps.signal?.aborted||!Number.isSafeInteger(plan.expiresAt)||now()>=plan.expiresAt||
       !/^[a-f0-9]{64}$/.test(plan.sha256)||approvedHash!==planHash)deny();
  };
  check();
  const initialize=prepareVideoInitializeCandidate(plan.owner,plan.byteLength,'large-offline');
  let used=false;
  async function mark(stage:Stage,extra:Omit<Checkpoint,'stage'|'planHash'>={}){
    await deps.checkpoint(Object.freeze({stage,planHash,...extra}));
  }
  async function send(request:Request,stage:Stage,extra:Omit<Checkpoint,'stage'|'planHash'>={}){
    check();await deps.authorize();check();
    // Persist attempted stage before any side effect. Never retry even if reply
    // is lost. A future durable implementation must reject replay across restarts.
    await mark(stage,extra);check();await deps.authorize();check();
    const r=await deps.exchange(request);
    if(!r||!Number.isInteger(r.status)||r.status<200||r.status>599||r.redirected!==false)deny();
    return r;
  }
  return Object.freeze({run:async()=>{
    if(used)deny();used=true;
    try{
      check();await deps.authorize();check();
      await source.verify(plan,now,deps.signal);
      const first=await send(initialize,'initialize-started');
      if(first.status!==200)deny();
      const init=parseVideoInitialization(first.body,plan.byteLength,now(),'large-offline');
      // Keep only canonical parsed fields; never keep mutable provider objects.
      const snapshot=Object.freeze({value:Object.freeze({video:init.video,uploadUrlsExpireAt:init.expiresAt,uploadToken:init.uploadToken,
        uploadInstructions:init.parts})});
      await mark('initialized',{video:init.video});
      const observations:PartObservation[]=[];
      await source.ranges(plan,snapshot,async part=>{
        if(part.index!==observations.length||now()>=init.expiresAt)deny();
        const capability=init.parts[part.index];
        if(part.firstByte!==capability.firstByte||part.lastByte!==capability.lastByte)deny();
        const r=await send(Object.freeze({url:capability.uploadUrl,method:'PUT',headers:Object.freeze({'content-type':'application/octet-stream'}),body:part.bytes}),
          'part-started',{index:part.index,partHash:part.sha256});
        if(![200,201].includes(r.status)||typeof r.etag!=='string')deny();
        const tag=r.etag.startsWith('"')&&r.etag.endsWith('"')?r.etag.slice(1,-1):r.etag;
        if(!/^[A-Za-z0-9_./~+=-]{1,4096}$/.test(tag)||observations.some(x=>x.etag===tag))deny();
        observations.push(Object.freeze({index:part.index,status:r.status,redirected:false,etag:tag}));
        await mark('part-accepted',{index:part.index,partHash:part.sha256,etag:tag});
      },now,deps.signal);
      const finalize=prepareVideoFinalizeCandidate(snapshot,plan.byteLength,observations,now(),'large-offline');
      const final=await send(finalize,'finalize-started',{video:init.video});
      if(![200,204].includes(final.status))deny();
      await mark('finalized',{video:init.video});
      const ready=await send(Object.freeze({url:'https://api.linkedin.com/rest/videos/'+encodeURIComponent(init.video),method:'GET',
        headers:Object.freeze({'linkedin-version':VIDEO_VERSION,'x-restli-protocol-version':'2.0.0','accept':'application/json'}),body:null}),'availability-started',{video:init.video});
      const availability=classifyVideoAvailability({video:init.video,owner:plan.owner,status:ready.status,redirected:ready.redirected,body:ready.body});
      if(availability!=='available'&&availability!=='pending')deny();
      await mark(availability,{video:init.video});
      return Object.freeze({state:availability==='available'?'available':'processing',parts:observations.length,byteLength:plan.byteLength,publicationEnabled:false,contractOnly:true});
    }catch{try{await mark('stopped');}catch{}deny();}
  }});
}
export function videoUploadReviewHashCandidate(plan:Plan){
  return hash(['video-upload-only-v1',plan.owner,plan.sha256,plan.byteLength,plan.expiresAt,VIDEO_VERSION]);
}

// Trusted broker port only. Each range request independently verifies the full
// original inside the broker. No source path, provider capability or credential
// crosses the socket. Caller still needs independently approved upload authority,
// live identity, durable attempt journal and bounded background executor.
export type VideoUploadRangeReader=(descriptor:Readonly<{sha256:string;byteLength:number}>,first:number,last:number,signal:AbortSignal)=>Promise<Buffer>;
export function createBrokerVideoUploadSequenceCandidate(read:VideoUploadRangeReader,raw:Plan,approvedHash:string,deps:Dependencies){
  const source:Source={
    async verify(p,now,outer){
      const signal=outer??new AbortController().signal;
      await deps.authorize();
      if(signal.aborted||now()>=p.expiresAt)deny();
      const b=await read(Object.freeze({sha256:p.sha256,byteLength:p.byteLength}),0,15,signal);
      if(!Buffer.isBuffer(b)||b.length!==16||signal.aborted||now()>=p.expiresAt)deny();
    },
    async ranges(p,initialization,consume,now,outer){
      const init=parseVideoInitialization(initialization,p.byteLength,now(),'large-offline');
      const descriptor=Object.freeze({sha256:p.sha256,byteLength:p.byteLength});
      const signal=outer??new AbortController().signal,aggregate=createHash('sha256');
      let total=0;
      const check=async()=>{
        if(signal.aborted||now()>=p.expiresAt||now()>=init.expiresAt)deny();
        await deps.authorize();
        if(signal.aborted||now()>=p.expiresAt||now()>=init.expiresAt)deny();
      };
      for(const [index,part] of init.parts.entries()){
        await check();
        const raw=await read(descriptor,part.firstByte,part.lastByte,signal);
        if(!Buffer.isBuffer(raw)||raw.length!==part.lastByte-part.firstByte+1)deny();
        const bytes=Buffer.from(raw);
        aggregate.update(bytes);total+=bytes.length;
        await check();
        await consume(Object.freeze({index,firstByte:part.firstByte,lastByte:part.lastByte,
          sha256:createHash('sha256').update(bytes).digest('hex'),bytes}));
        await check();
      }
      if(total!==p.byteLength||aggregate.digest('hex')!==p.sha256)deny();
      await source.verify(p,now,signal);
      await check();
    }
  };
  return createVideoUploadSequenceFromSourceCandidate(source,raw,approvedHash,deps);
}
