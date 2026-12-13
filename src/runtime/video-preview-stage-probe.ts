// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Staged namespace probe: inspect mount flags, lock and file metadata only.
// No journal contents, source bytes, credentials, provider or socket traffic.
import { constants as C } from 'node:fs';
import { open,readFile,lstat } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { inspectLockedVideoStorageCandidate } from './video-installed-storage.ts';
const root='/var/lib/smm-video-broker';
// Linux O_PATH (010000000 octal) obtains a metadata-only descriptor even
// for a traversal-only 0711 directory. Node does not expose it on all releases.
const LINUX_O_PATH=0o10000000;
export async function visiblePreviewMountOptions(path:string){
  if(process.platform!=='linux')throw Error('Linux mount namespace required');
  const fd=await open(path,LINUX_O_PATH|C.O_DIRECTORY|C.O_NOFOLLOW);
  try{
    const opened=await fd.stat({bigint:true}),named=await lstat(path,{bigint:true});
    if(!opened.isDirectory()||!named.isDirectory()||opened.dev!==named.dev||opened.ino!==named.ino)throw Error('preview directory changed');
    const id=(await readFile('/proc/self/fdinfo/'+fd.fd,'utf8')).match(/^mnt_id:\s+([1-9]\d*)$/m)?.[1];
    const rows=(await readFile('/proc/self/mountinfo','utf8')).split('\n').filter(l=>l.split(' ')[0]===id);
    const options=rows[0]?.split(' ')[5]?.split(',')??[];
    if(!id||rows.length!==1||!options.length)throw Error('preview mount unavailable');
    return Object.freeze(options);
  }finally{await fd.close();}
}
async function requireReadOnly(path:string){
  const options=await visiblePreviewMountOptions(path);
  if(!options.includes('ro')||options.includes('rw'))throw Error('preview mount is not read-only');
}
async function run(){
if(process.argv.length!==2||!process.getuid?.()||process.getuid()===65534)throw Error('invalid probe identity');
await inspectLockedVideoStorageCandidate('preview');
for(const p of [root,root+'/input','/var/lib/smm-video-capacity','/var/lib/smm-video-capacity/locks'])await requireReadOnly(p);
const journal=root+'/video-jobs.sqlite',s=await lstat(journal);
if(!s.isFile()||s.nlink!==1||s.uid!==process.getuid()||(s.mode&0o7777)!==0o600)throw Error('invalid journal metadata');
// Opening an existing file without truncation would not change bytes. It MUST
// fail with EROFS for this same-UID worker; other errors are not certification.
let rejected=false;
try{
  const f=await open(journal,C.O_WRONLY|C.O_NOFOLLOW);await f.close();
}catch(e){if((e as NodeJS.ErrnoException).code!=='EROFS')throw e;rejected=true;}
if(!rejected)throw Error('journal unexpectedly writable');
console.log('VIDEO_PREVIEW_READ_ONLY_NAMESPACE_OK');
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)await run();
