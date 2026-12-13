// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Owner-only append journal for an upload attempt. A claim is never reopened,
// even after process failure or approval expiry. No provider communication.
import { constants as C } from 'node:fs';
import { lstat,realpath,open } from 'node:fs/promises';
import { join,resolve } from 'node:path';
import { createHash } from 'node:crypto';
type Identity=Readonly<{owner:string;sha256:string;byteLength:number;planHash:string}>;
type Entry=Readonly<{stage:string;planHash:string;index?:number;partHash?:string;video?:string;etag?:string}>;
const hex=/^[a-f0-9]{64}$/;
function deny():never{throw Error('video upload journal denied');}
export async function claimVideoUploadAttemptCandidate(root:string,raw:Identity,now=Date.now){
  const id=Object.freeze({...raw});
  if(!/^urn:li:person:[A-Za-z0-9_-]{1,128}$/.test(id.owner)||!hex.test(id.sha256)||!hex.test(id.planHash)||
     !Number.isSafeInteger(id.byteLength)||id.byteLength<16||id.byteLength>160*1024*1024)deny();
  const uid=process.getuid?.(),dir=await lstat(root);
  if(uid===undefined||resolve(root)!==root||await realpath(root)!==root||!dir.isDirectory()||dir.uid!==uid||(dir.mode&0o7777)!==0o700)deny();
  // Stable across approval changes. No second registration for this owner and
  // original without a distinct explicitly reviewed recovery mechanism.
  const key=createHash('sha256').update(JSON.stringify([id.owner,id.sha256])).digest('hex');
  const path=join(root,key+'.jsonl');
  const f=await open(path,C.O_WRONLY|C.O_CREAT|C.O_EXCL|C.O_NOFOLLOW|C.O_APPEND,0o600);
  let closed=false,busy=false,failed=false,stage='claimed',part=0,partHash='',video='';
  async function append(data:unknown){
    const t=now();if(!Number.isSafeInteger(t)||t<1)deny();
    const line=JSON.stringify({at:t,data})+'\n';
    if(Buffer.byteLength(line)>16384)deny();
    await f.writeFile(line);await f.sync();
  }
  try{
    const s=await f.stat();
    if(!s.isFile()||s.nlink!==1||s.uid!==uid||(s.mode&0o7777)!==0o600)deny();
    await append({stage:'claimed',...id});
    const d=await open(root,C.O_RDONLY|C.O_DIRECTORY|C.O_NOFOLLOW);
    try{await d.sync();}finally{await d.close();}
  }catch{await f.close();deny();}
  return Object.freeze({
    async checkpoint(e:Entry){
      if(closed||busy||failed)deny();busy=true;
      try{
        if(e.planHash!==id.planHash||Object.keys(e).some(k=>!['stage','planHash','index','partHash','video','etag'].includes(k)))deny();
        const allowed:Record<string,string[]>={claimed:['initialize-started'], 'initialize-started':['initialized'],initialized:['part-started'],
          'part-started':['part-accepted'],'part-accepted':['part-started','finalize-started'],'finalize-started':['finalized'],
          finalized:['availability-started'],'availability-started':['available','pending']};
        if(!allowed[stage]?.includes(e.stage)&&!(e.stage==='stopped'&&allowed[stage]))deny();
        if(e.stage==='initialized'){
          if(!e.video||!/^urn:li:video:[A-Za-z0-9_-]{1,128}$/.test(e.video))deny();
          video=e.video;
        }
        if(['finalize-started','finalized','availability-started','available','pending'].includes(e.stage)&&e.video!==video)deny();
        if(e.stage==='part-started'||e.stage==='part-accepted'){
          if(e.index!==part||part>=64||!e.partHash||!hex.test(e.partHash))deny();
          if(e.stage==='part-started'){if(e.etag!==undefined)deny();partHash=e.partHash;}
          else{
            if(e.partHash!==partHash||!e.etag||! /^[A-Za-z0-9_./~+=-]{1,4096}$/.test(e.etag))deny();
            part++;
          }
        }else if(e.index!==undefined||e.partHash!==undefined||e.etag!==undefined)deny();
        if(!['initialized','finalize-started','finalized','availability-started','available','pending'].includes(e.stage)&&e.video!==undefined)deny();
        await append(e);stage=e.stage;
      }catch{failed=true;deny();}finally{busy=false;}
    },
    async close(){if(busy)deny();if(!closed){closed=true;await f.close();}}
  });
}
