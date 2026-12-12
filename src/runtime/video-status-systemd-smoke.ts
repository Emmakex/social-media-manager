// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Synthetic status harness; never accepts a production state root.
import { openVideoJobJournalCandidate } from './video-job-journal.ts';
import { runVideoStatusServiceCandidate } from './video-status-service.ts';
import { requestInstalledVideoStatusCandidate } from './video-status-transport.ts';
import { open,lstat } from 'node:fs/promises';
import { constants as C } from 'node:fs';
import { join } from 'node:path';
async function denyOpen(path:string,flags:number,allowed:string[]){
  try{const f=await open(path,flags);await f.close();}
  catch(e){if(allowed.includes((e as NodeJS.ErrnoException).code??''))return;throw e;}
  throw Error('sandbox unexpectedly permits access');
}
async function run(){
  const [mode,root]=process.argv.slice(2);
  if(!process.getuid?.()||process.getuid()===65534)throw Error('wrong uid');
  if(mode==='client'){
    if(process.argv.length!==3)throw Error('unexpected args');
    const r=await requestInstalledVideoStatusCandidate();
    if(r.state!=='queued'||r.ingestionEnabled||r.publicationEnabled)throw Error('wrong result');
    console.log('VIDEO_STATUS_GATEWAY_QUERY_OK');return;
  }
  if(process.argv.length!==4||!/^\/run\/smm-vstatus-lab\.[A-Za-z0-9]{8}\/state$/.test(root??''))throw Error('wrong lab');
  const st=await lstat(root);
  if(st.uid!==process.getuid()||(st.mode&0o7777)!==0o700)throw Error('wrong lab owner');
  if(mode==='init'){
    const j=await openVideoJobJournalCandidate(root);
    try{if(j.status().state!=='idle')throw Error('not fresh');j.submit('a'.repeat(64),64);}finally{j.close();}
    console.log('VIDEO_STATUS_SYNTHETIC_JOURNAL_READY');return;
  }
  if(mode!=='serve')throw Error('wrong mode');
  await denyOpen(join(root,'video-jobs.sqlite'),C.O_RDWR,['EROFS','EACCES','EPERM']);
  await denyOpen(join(root,'input','source.mp4'),C.O_RDONLY,['EACCES','EPERM']);
  console.error('VIDEO_STATUS_OS_WRITE_AND_INPUT_DENIED');
  await runVideoStatusServiceCandidate(root);
}
try{await run();}catch{console.error('VIDEO_STATUS_SMOKE_FAILED');process.exitCode=1;}
