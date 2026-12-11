// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Local-only maintenance. No OAuth, network, gate creation or provider access.
import { lstat, realpath } from 'node:fs/promises';
import { basename, dirname, isAbsolute, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { PrivateImageStore } from '../storage/private-image-store.ts';
import { QuotaImageStore, DEFAULT_MEDIA_QUOTA } from '../storage/quota-image-store.ts';

export async function sweepMediaAssets(root:string, now=Date.now){
  const uid=process.getuid?.();
  if(uid===undefined||!isAbsolute(root)||resolve(root)!==root||basename(root)!=='media-assets')
    throw Error('invalid maintenance root');
  const parent=dirname(root);
  for(const path of [parent,root]){
    const s=await lstat(path);
    if(!s.isDirectory()||s.uid!==uid||(s.mode&0o7777)!==0o700||await realpath(path)!==path)
      throw Error('unsafe maintenance directory');
  }
  const base=await PrivateImageStore.connect(root,now);
  const store=new QuotaImageStore(root,base,DEFAULT_MEDIA_QUOTA,now);
  // Same on-disk exclusive lock as live ingestion; never remove a stale lock.
  return store.sweep('smm-owner-workspace');
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  try{
    if(process.getuid?.()===0||process.argv.length!==3)throw Error('invalid maintenance invocation');
    const result=await sweepMediaAssets(process.argv[2]);
    console.log('MEDIA_MAINTENANCE_OK '+JSON.stringify(result));
  }catch{
    // Do not leak paths, file names, ALT, exception text or bytes.
    console.error('MEDIA_MAINTENANCE_REJECTED');
    process.exitCode=1;
  }
}
