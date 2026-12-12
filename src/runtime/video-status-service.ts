// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Status-only service entrypoint: it never creates a job or calls the decoder.
import { openVideoJobJournalCandidate } from './video-job-journal.ts';
import { serveVideoStatusStdioCandidate } from './video-status-transport.ts';
import { lstat } from 'node:fs/promises';
const root='/var/lib/smm-video-broker';
async function run(){
  if(process.argv.length!==2||!process.getuid?.()||process.getuid()===65534)throw Error('invalid service identity');
  const st=await lstat(root);
  if(st.uid!==process.getuid()||!st.isDirectory()||(st.mode&0o7777)!==0o700)throw Error('invalid state root');
  const j=await openVideoJobJournalCandidate(root,Date.now,true);
  try{await serveVideoStatusStdioCandidate(()=>j.status());}finally{j.close();}
}
try{await run();}catch{console.error('VIDEO_STATUS_SERVICE_UNAVAILABLE');process.exitCode=1;}
