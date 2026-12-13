// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Fixed-path accepted-stream preview service. Launched only by the dedicated
// systemd unit under the same exclusive flock as the broker's writers.
import { inspectLockedVideoStorageCandidate } from './video-installed-storage.ts';
import { serveInstalledVideoPreviewStdioCandidate } from './video-preview-transport-candidate.ts';
import { pathToFileURL } from 'node:url';
async function run(){
  if(!process.getuid?.()||process.getuid()===65534||process.argv.length!==2)throw Error('preview rejected');
  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(),12000);
  const stop=()=>controller.abort();
  process.once('SIGTERM',stop);process.once('SIGINT',stop);
  try{
    await inspectLockedVideoStorageCandidate('preview');
    if(controller.signal.aborted)throw Error('preview rejected');
    await serveInstalledVideoPreviewStdioCandidate(controller.signal);
  }finally{clearTimeout(timer);process.off('SIGTERM',stop);process.off('SIGINT',stop);}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  try{await run();}catch{console.error('VIDEO_PREVIEW_SERVICE_UNAVAILABLE');process.exitCode=1;}
}
