// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Owner-local runtime candidate. No proxy registration or installation.
import { join } from 'node:path';
import { homedir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { readUnifiedImageConfig,createUnifiedImageIntrospector,IMAGE_UNIFIED_HTTP_PORT } from './image-unified-config.ts';
import { connectUnifiedImageMongo } from '../storage/image-unified-mongo.ts';
import { createUnifiedImageComposition } from '../service/image-unified-composition.ts';
import { startUnifiedImageHttp } from './image-unified-http.ts';
import { createMultimediaIssuerRelay } from './image-unified-issuer-relay.ts';
import { OwnerSessions,verifyOwnerPassword } from './owner-session.ts';
export async function startUnifiedImageService(directory:string){
  const {cfg,ca}=await readUnifiedImageConfig(directory);
  const database=await connectUnifiedImageMongo(cfg.database);
  let composition:Awaited<ReturnType<typeof createUnifiedImageComposition>>|undefined;
  try{
    composition=await createUnifiedImageComposition({...database,directory,vault:join(homedir(),'.smm-linkedin-personal'),
      reviewSessions:new OwnerSessions(p=>verifyOwnerPassword(cfg.reviewVerifier,p)),
      executionSessions:new OwnerSessions(p=>verifyOwnerPassword(cfg.executionVerifier,p)),
      oauthConfig:{resource:cfg.resource,issuer:cfg.issuer,clientId:cfg.clientId},
      oauthDependencies:{introspect:createUnifiedImageIntrospector(cfg,ca),
        resolveBinding:async(i,s)=>i===cfg.issuer&&s===cfg.subject?{actorId:'smm-owner',workspaceId:'smm-owner-workspace',enabled:true}:null}});
    const http=await startUnifiedImageHttp(composition,IMAGE_UNIFIED_HTTP_PORT,createMultimediaIssuerRelay(cfg.callback,ca));
    return Object.freeze({port:http.port,close:async()=>{try{await http.close();}finally{try{await composition?.close();}finally{await database.close();}}}});
  }catch{try{await composition?.close();}finally{await database.close();}throw Error('multimedia service startup denied');}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  try{
    if(process.argv.length!==2||process.getuid?.()===0)throw Error('owner-local invocation required');
    const app=await startUnifiedImageService(join(homedir(),'.smm-multimedia'));
    console.log('MULTIMEDIA_LOOPBACK_READY');
    let closing=false;const close=()=>{if(closing)return;closing=true;void app.close().then(()=>{process.exitCode=0;},()=>{process.exitCode=1;});};
    process.once('SIGTERM',close);process.once('SIGINT',close);
  }catch{console.error('MULTIMEDIA_STARTUP_DENIED');process.exitCode=1;}
}
