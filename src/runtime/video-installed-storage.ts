// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Linux installed storage guard. No network, writes, media reads or publication.
import { lstat,realpath,open,readFile,statfs } from 'node:fs/promises';
import { constants as C } from 'node:fs';
import { spawnSync } from 'node:child_process';
const INPUT='/var/lib/smm-video-broker/input';
const ROOT='/var/lib/smm-video-broker';
const STORAGE='/var/lib/smm-video-capacity';
const IMAGE=STORAGE+'/input.ext4';
export const VIDEO_BROKER_LOCK=STORAGE+'/locks/broker.lock';
function deny():never{throw Error('video storage or lock unavailable');}
export function parseInstalledVideoMountCandidate(raw:string,visibleId?:string,access:'writer'|'preview'='writer'){
  const matches=raw.split('\n').filter(line=>line.split(' ')[4]===INPUT);
  if(!matches.length||(visibleId===undefined&&matches.length!==1))deny();
  const layers=matches.map(line=>{
    const sections=line.split(' - ');
    if(sections.length!==2)deny();
    const [id,,device,root,target,options]=sections[0].split(' '),right=sections[1].split(' ');
    if(!/^[1-9]\d*$/.test(id)||!/^7:\d+$/.test(device)||root!=='/'||target!==INPUT||
       right.length!==3||right[0]!=='ext4'||!/^\/dev\/loop\d+$/.test(right[1]))deny();
    return {id,device,source:right[1],options:options.split(',')};
  });
  // Systemd may create stacked bind mounts of the same volume. Select only
  // the mount ID of the actual open directory descriptor, not the last row.
  const selected=visibleId===undefined?layers:layers.filter(m=>m.id===visibleId);
  if(selected.length!==1||new Set(layers.map(m=>m.id)).size!==layers.length)deny();
  const m=selected[0];
  if(layers.some(x=>x.device!==m.device||x.source!==m.source))deny();
  const mode=access==='preview'?'ro':'rw';
  if(![mode,'nodev','nosuid','noexec'].every(x=>m.options.includes(x))||m.options.includes(mode==='ro'?'rw':'ro'))deny();
  return Object.freeze({id:m.id,device:m.device,source:m.source});
}
export function verifyVideoCapacityCandidate(blocks:bigint,bsize:bigint){
  if(bsize!==4096n||blocks*bsize>201326592n||blocks*bsize<=178257920n)deny();
}
export async function inspectInstalledVideoStorageCandidate(access:'writer'|'preview'='writer'){
  const uid=process.getuid?.();
  if(!uid||uid===65534)deny();
  for(const path of [ROOT,INPUT,STORAGE,STORAGE+'/locks']){
    const s=await lstat(path),broker=path===ROOT||path===INPUT;
    if(await realpath(path)!==path||!s.isDirectory()||s.uid!==(broker?uid:0)||
       (s.mode&0o7777)!==(broker?0o700:0o711))deny();
  }
  const lock=await lstat(VIDEO_BROKER_LOCK);
  if(!lock.isFile()||lock.uid!==uid||lock.nlink!==1||(lock.mode&0o7777)!==0o600)deny();
  const image=await lstat(IMAGE);
  if(!image.isFile()||image.uid!==0||image.nlink!==1||(image.mode&0o7777)!==0o600||
     image.size!==201326592||image.blocks*512<201326592)deny();
  const f=await open(INPUT,C.O_RDONLY|C.O_DIRECTORY|C.O_NOFOLLOW);
  try{
    const stat=await f.stat({bigint:true});
    const fdinfo=await readFile('/proc/self/fdinfo/'+f.fd,'utf8');
    const id=fdinfo.match(/^mnt_id:\s+([1-9]\d*)$/m)?.[1];
    if(!id||stat.uid!==BigInt(uid)||(stat.mode&0o7777n)!==0o700n)deny();
    const mount=parseInstalledVideoMountCandidate(await readFile('/proc/self/mountinfo','utf8'),id,access);
    const sys='/sys/dev/block/'+mount.device+'/loop/backing_file';
    if((await readFile(sys,'utf8')).trim()!==IMAGE)deny();
    const fs=await statfs(INPUT,{bigint:true});
    if(fs.type!==0xef53n)deny();
    verifyVideoCapacityCandidate(fs.blocks,fs.bsize);
    const end=parseInstalledVideoMountCandidate(await readFile('/proc/self/mountinfo','utf8'),id,access);
    if(JSON.stringify(end)!==JSON.stringify(mount))deny();
    const named=await lstat(INPUT,{bigint:true});
    if(named.dev!==stat.dev||named.ino!==stat.ino)deny();
    return Object.freeze({mountId:mount.id,device:mount.device,inode:String(stat.ino)});
  }finally{await f.close();}
}
// Diagnostic only. A competing lock denial does not prove this process owns
// the lock. The trusted systemd/launcher must wrap every writer in flock.
export async function inspectLockedVideoStorageCandidate(access:'writer'|'preview'='writer'){
  const a=await inspectInstalledVideoStorageCandidate(access);
  const r=spawnSync('/usr/bin/flock',['-n','-E','75',VIDEO_BROKER_LOCK,'/usr/bin/true'],{timeout:5000});
  if(r.status!==75||r.error)deny();
  const b=await inspectInstalledVideoStorageCandidate(access);
  if(JSON.stringify(a)!==JSON.stringify(b))deny();
  return b;
}
