// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Status-only service entrypoint: it never creates a job or calls the decoder.
import { openVideoJobJournalCandidate } from './video-job-journal.ts';
import { serveVideoStatusStdioCandidate } from './video-status-transport.ts';
import { lstat } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
export async function runVideoStatusServiceCandidate(root:string){
  if(!process.getuid?.()||process.getuid()===65534)throw Error('invalid service identity');
  const st=await lstat(root);
  if(st.uid!==process.getuid()||!st.isDirectory()||(st.mode&0o7777)!==0o700)throw Error('invalid state root');
  const j=await openVideoJobJournalCandidate(root,Date.now,true);
  try{await serveVideoStatusStdioCandidate(()=>j.status());}finally{j.close();}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  try{
    if(process.argv.length!==2)throw Error('unexpected arguments');
    await runVideoStatusServiceCandidate('/var/lib/smm-video-broker');
  }catch{console.error('VIDEO_STATUS_SERVICE_UNAVAILABLE');process.exitCode=1;}
}
