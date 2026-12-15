// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Offline validation candidate. Native decoders must run inside a dedicated
// network-disabled OS sandbox before this can be wired to the gateway.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { constants as C } from 'node:fs';
import { open, type FileHandle } from 'node:fs/promises';
import { VIDEO_STAGE_MAX_BYTES } from '../providers/chatgpt-video-stage.ts';

const PROBE='/usr/bin/ffprobe',DECODE='/usr/bin/ffmpeg';
const INPUT='/proc/self/fd/3';
const OUTPUT_MAX=64*1024;
export const VIDEO_PROBE_MS=15_000;
export const VIDEO_DECODE_MS=300_000;
function denied():never{throw Error('video validation rejected or unavailable');}
export type VideoValidationStage='arguments'|'open'|'initial-stat'|'initial-digest'|'probe-exec'|'probe-profile'|'decode-exec'|'final-digest'|'final-stat'|'close';
export class VideoValidationFailure extends Error{
  readonly stage:VideoValidationStage;
  constructor(stage:VideoValidationStage){super('video validation rejected or unavailable');this.stage=stage;}
}
function record(v:unknown):Record<string,unknown>{
  if(!v||typeof v!=='object'||Array.isArray(v)||Object.getPrototypeOf(v)!==Object.prototype)denied();
  return v as Record<string,unknown>;
}
function int(v:unknown,min:number,max:number):number{
  if(typeof v!=='number'||!Number.isSafeInteger(v)||v<min||v>max)denied();return v;
}
function decimal(v:unknown,min:number,max:number):number{
  if(typeof v!=='string'||!/^\d{1,9}(?:\.\d{1,9})?$/.test(v))denied();
  const n=Number(v);if(n<min||n>max)denied();return n;
}
export function validateVideoProbeCandidate(raw:unknown,expectedBytes:number){
  int(expectedBytes,16,VIDEO_STAGE_MAX_BYTES);
  const p=record(raw),f=record(p.format);
  if(f.format_name!=='mov,mp4,m4a,3gp,3g2,mj2'||f.nb_streams!==2||
    decimal(f.size,16,VIDEO_STAGE_MAX_BYTES)!==expectedBytes||!Array.isArray(p.streams)||p.streams.length!==2)denied();
  const streams=p.streams.map(record);
  const video=streams.find(s=>s.codec_type==='video'),audio=streams.find(s=>s.codec_type==='audio');
  if(!video||!audio||video.codec_name!=='h264'||audio.codec_name!=='aac'||
    record(video.disposition).attached_pic!==0||record(audio.disposition).attached_pic!==0)denied();
  const vi=int(video.index,0,1),ai=int(audio.index,0,1);
  if(vi===ai)denied();
  const width=int(video.width,128,1920),height=int(video.height,128,1920);
  if(width%2||height%2||width*height>1920*1080)denied();
  const duration=decimal(f.duration,1,300);
  if(Math.abs(decimal(video.duration,1,301)-duration)>0.25||
     Math.abs(decimal(audio.duration,1,301)-duration)>0.25)denied();
  if(typeof video.avg_frame_rate!=='string'||!/^[1-9]\d{0,7}\/[1-9]\d{0,7}$/.test(video.avg_frame_rate))denied();
  const [num,den]=video.avg_frame_rate.split('/').map(Number),fps=num/den;
  if(fps<15||fps>60)denied();
  const channels=int(audio.channels,1,2),sampleRate=decimal(audio.sample_rate,44100,48000);
  if(sampleRate!==44100&&sampleRate!==48000)denied();
  return Object.freeze({byteLength:expectedBytes,width,height,duration,fps,channels,sampleRate,
    videoCodec:'h264' as const,audioCodec:'aac' as const,videoIndex:vi,audioIndex:ai});
}
export function probeArgsCandidate(){
  return ['-v','error','-protocol_whitelist','file,pipe','-enable_drefs','0','-use_absolute_path','0',
    '-show_entries','format=format_name,duration,size,nb_streams:stream=index,codec_type,codec_name,width,height,avg_frame_rate,duration,channels,sample_rate:stream_disposition=attached_pic',
    '-of','json','-i',INPUT];
}
export function decodeArgsCandidate(){
  return ['-nostdin','-v','error','-xerror','-err_detect','explode','-threads','2',
    '-protocol_whitelist','file,pipe','-enable_drefs','0','-use_absolute_path','0',
    '-i',INPUT,'-map','0:v:0','-map','0:a:0','-threads','2','-f','null','-'];
}
function runNative(exe:string,args:string[],fd:number,ms:number,signal?:AbortSignal):Promise<Buffer>{
  return new Promise((resolve,reject)=>{
    if(signal?.aborted){reject(Error('video validation rejected or unavailable'));return;}
    const child=spawn(exe,args,{stdio:['ignore','pipe','ignore',fd],env:{PATH:'/usr/bin:/bin',LANG:'C',LC_ALL:'C'},shell:false});
    const chunks:Buffer[]=[];let total=0,failed=false;
    const stop=()=>{failed=true;child.kill('SIGKILL');};
    const timer=setTimeout(stop,ms);
    const cleanup=()=>{clearTimeout(timer);signal?.removeEventListener('abort',stop);};
    signal?.addEventListener('abort',stop,{once:true});if(signal?.aborted)stop();
    const stdout=child.stdout;
    if(!stdout)stop();
    stdout?.on('data',(b:Buffer)=>{
      if(failed)return;
      total+=b.length;if(total>OUTPUT_MAX){stop();return;}chunks.push(Buffer.from(b));
    });
    stdout?.on('error',stop);
    child.once('error',()=>{cleanup();reject(Error('video validation rejected or unavailable'));});
    child.once('close',(code,why)=>{
      cleanup();
      if(failed||code!==0||why!==null){reject(Error('video validation rejected or unavailable'));return;}
      resolve(Buffer.concat(chunks,total));
    });
  });
}
async function digest(f:FileHandle,size:number,signal?:AbortSignal){
  const hash=createHash('sha256'),b=Buffer.alloc(64*1024);let off=0;
  while(off<size){
    if(signal?.aborted)denied();
    const r=await f.read(b,0,Math.min(b.length,size-off),off);
    if(!r.bytesRead)denied();hash.update(b.subarray(0,r.bytesRead));off+=r.bytesRead;
  }
  if((await f.read(b,0,1,size)).bytesRead!==0)denied();
  return hash.digest('hex');
}
// Intended for an operator-controlled read-only staged file in a future isolated
// service, not for untrusted arbitrary gateway paths. No transformation or output MP4.
export async function validateStagedVideoCandidate(path:string,expectedBytes:number,expectedSha256:string,signal?:AbortSignal){
  let stage:VideoValidationStage='arguments';
  try{
    int(expectedBytes,16,VIDEO_STAGE_MAX_BYTES);
    if(!/^[a-f0-9]{64}$/.test(expectedSha256)||signal?.aborted)denied();
    stage='open';
    const f=await open(path,C.O_RDONLY|C.O_NOFOLLOW|C.O_NONBLOCK);
    try{
      stage='initial-stat';
      const before=await f.stat();
      if(!before.isFile()||before.nlink!==1||before.size!==expectedBytes)denied();
      stage='initial-digest';
      if(await digest(f,expectedBytes,signal)!==expectedSha256)denied();
      stage='probe-exec';
      const output=await runNative(PROBE,probeArgsCandidate(),f.fd,VIDEO_PROBE_MS,signal);
      stage='probe-profile';
      const meta=validateVideoProbeCandidate(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(output)),expectedBytes);
      stage='decode-exec';
      await runNative(DECODE,decodeArgsCandidate(),f.fd,VIDEO_DECODE_MS,signal);
      stage='final-digest';
      if(await digest(f,expectedBytes,signal)!==expectedSha256)denied();
      stage='final-stat';
      const after=await f.stat();
      if(after.dev!==before.dev||after.ino!==before.ino||after.nlink!==1||after.size!==before.size||
         after.mtimeMs!==before.mtimeMs||after.ctimeMs!==before.ctimeMs||signal?.aborted)denied();
      stage='close';
      return Object.freeze({...meta,sha256:expectedSha256,decoderVerified:true as const,publicationEnabled:false as const});
    }finally{await f.close();}
  }catch{throw new VideoValidationFailure(stage);}
}
